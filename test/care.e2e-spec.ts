import { Ctx, mdiEvent, member, saveCard, start, stripeEvent } from './harness';

let ctx: Ctx;
beforeAll(async () => {
  ctx = await start('care', 4);
  await ctx.db.product.updateMany({ data: { mdiOfferingId: '11111111-1111-4111-8111-111111111111' } });
});
afterAll(() => ctx.close());
afterEach(() => { ctx.stripe.decline = false; ctx.mdi.fail = []; });

const number = (ref: string) => ({ number: Number(ref.slice(4)) });
const row = (ref: string) => ctx.db.case.findUniqueOrThrow({ where: number(ref), include: { subscription: { include: { payments: true } } } });
async function patient(name: string, over = {}) {
  const m = await member(ctx, `${name}@patients.test`, over);
  await saveCard(ctx, m.caseId);
  const c = await row(m.caseId);
  return { ...m, id: c.id, remote: ctx.mdi.cases.get(c.mdiCaseId!), mdiPatient: (await ctx.db.patientProfile.findUniqueOrThrow({ where: { id: c.patientId } })).mdiPatientId! };
}
const update = (p: { remote: any }) => mdiEvent(ctx, { event_type: 'case_updated', case_id: p.remote.case_id });

it('follows a patient from intake to delivery', async () => {
  const p = await patient('journey');
  expect(p.remote.external_id).toBe(p.caseId);
  const sent = ctx.mdi.calls.find((c) => c.path === '/partner/cases' && c.body.external_id === p.caseId)!.body;
  expect(sent.case_offerings).toEqual([{ offering_id: '11111111-1111-4111-8111-111111111111' }]);
  expect(sent.case_questions).toEqual(expect.arrayContaining([expect.objectContaining({ answer: 'Yes: Lisinopril 10 mg daily' })]));
  const person = ctx.mdi.calls.filter((c) => c.path === '/partner/patients').at(-1)!.body;
  expect(person).toMatchObject({ date_of_birth: '1986-04-12', gender: 2, height: 170.2, weight: 86.2, blood_pressure: '124/78', address: { state_name: 'Florida', zip_code: '33131' } });
  expect(person.driver_license_id).toBeTruthy();

  p.remote.clinician = { clinician_id: 'c1', first_name: 'Dana', last_name: 'Sample', suffix: 'MD' };
  ctx.mdi.setStatus(p.remote, 'assigned');
  await update(p);
  expect((await p.b.get('/me/case')).body.data).toMatchObject({ status: 'assigned', clinician: { name: 'Dana Sample', suffix: 'MD' } });
  expect((await p.b.get('/me/subscription')).body.data).toBeNull();
  expect(ctx.stripe.charges).toHaveLength(0);

  ctx.mdi.setStatus(p.remote, 'approved');
  p.remote.rx = [{ case_prescription_id: 'rx1', name: 'Sample Rx', pharmacy_name: 'Pharmacy', directions: 'Weekly', quantity: 4, dispense_unit_name: 'mL', days_supply: 28, refills: 2 }];
  p.remote.orders = [{ id: 'o1', status: 'shipped', tracking_number: 'T1', tracking_url: 'javascript:alert(1)', sequence_number: 1, sequence_total: 6 }];
  p.remote.notes = [{ text: 'Private clinical note', created_at: '2026-01-02T00:00:00Z' }];
  await update(p);
  await update(p);
  expect(ctx.stripe.charges).toHaveLength(1);
  const price = await ctx.db.planPrice.findFirstOrThrow({ where: { productSlug: 'compounded-semaglutide', months: 6 } });
  expect(ctx.stripe.charges[0]).toMatchObject({ amount: price.monthlyPriceCents * 6, off_session: true });
  expect(JSON.stringify(ctx.stripe.charges[0])).not.toMatch(/semaglutide/i);
  expect((await p.b.get('/me/subscription')).body.data.status).toBe('active');
  expect((await p.b.get('/me/prescription')).body.data).toMatchObject({ name: 'Sample Rx', refillsRemaining: 2 });
  const [order] = (await p.b.get('/me/orders')).body.data;
  expect(order).toMatchObject({ status: 'shipped', trackingNumber: 'T1', sequence: '1 of 6' });
  expect(order.trackingUrl).toBeUndefined();
  expect(JSON.stringify((await p.b.get('/me/case')).body)).not.toContain('Private clinical note');
  expect(JSON.stringify(await ctx.db.case.findMany())).not.toContain('Private clinical note');
  expect(ctx.mail.filter((m) => m.to === 'journey@patients.test' && /receipt/.test(m.subject))).toHaveLength(1);
});

describe('sending cases', () => {
  it('never creates a case twice when the answer was lost', async () => {
    const m = await member(ctx, 'lost@patients.test');
    ctx.mdi.fail = [{ match: /POST \/partner\/cases$/, status: 0, times: 1 }];
    await expect(saveCard(ctx, m.caseId)).rejects.toThrow('MDI no answer');
    expect((await row(m.caseId)).mdiState).toBe('pending');
    await ctx.jobs.tick('mdi.reconcile');
    await ctx.jobs.drain();
    expect((await row(m.caseId)).mdiState).toBe('synced');
    expect([...ctx.mdi.cases.values()].filter((c) => c.external_id === m.caseId)).toHaveLength(1);
  });
  it('keeps a refused case for staff without copying patient details', async () => {
    const m = await member(ctx, 'refused@patients.test');
    ctx.mdi.fail = [{ match: /POST \/partner\/patients$/, status: 422, times: 1 }];
    await saveCard(ctx, m.caseId);
    const c = await row(m.caseId);
    expect(c.mdiState).toBe('failed');
    expect(c.mdiError).toContain('email');
    expect(c.mdiError).not.toContain('secret.example');
    expect(ctx.mail.some((x) => x.subject.includes(`${m.caseId} could not be sent`))).toBe(true);
  });
  it('leaves an unknown status alone', async () => {
    const p = await patient('unknown');
    ctx.mdi.setStatus(p.remote, 'something_new');
    await update(p);
    expect((await row(p.caseId)).status).toBe('created');
  });
});

describe('payments', () => {
  it('asks for a new card after a decline and charges once', async () => {
    const p = await patient('declined');
    ctx.stripe.decline = true;
    const before = ctx.stripe.charges.length;
    ctx.mdi.setStatus(p.remote, 'approved');
    await update(p);
    ctx.mdi.setStatus(p.remote, 'processing');
    await update(p);
    await ctx.jobs.tick('payments.reconcile');
    await ctx.jobs.drain();
    expect(ctx.stripe.charges.length).toBe(before + 1); // the same card is not tried again
    expect((await p.b.get('/me/case')).body.data.tasks[0].title).toBe('Update your card');
    expect((await p.b.get('/me/subscription')).body.data).toBeNull();
    ctx.stripe.decline = false;
    const r = await p.b.post('/me/payment-method/setup');
    expect(r.body.data.clientSecret).toMatch(/^secret_/);
    await saveCard(ctx, p.caseId);
    expect((await p.b.get('/me/subscription')).body.data.status).toBe('active');
    expect((await p.b.get('/me/case')).body.data.tasks).toEqual([]);
    expect((await row(p.caseId)).subscription!.payments.map((x) => x.status).sort()).toEqual(['failed', 'succeeded']);
    expect((await p.b.post('/me/payment-method/setup')).status).toBe(409);
  });
  it('does not charge a patient who asked to cancel, or a rejected case', async () => {
    const before = ctx.stripe.charges.length;
    const p = await patient('quit');
    await p.b.post('/me/subscription/cancel', { reason: 'Changed my mind' });
    ctx.mdi.setStatus(p.remote, 'approved');
    await update(p);
    const q = await patient('rejected');
    ctx.mdi.setStatus(q.remote, 'cancelled');
    await update(q);
    await ctx.jobs.tick('payments.reconcile');
    await ctx.jobs.drain();
    expect(ctx.stripe.charges.length).toBe(before);
    expect((await row(q.caseId)).subscription!.status).toBe('cancelled');
  });
  it('charges once when several workers run together', async () => {
    const p = await patient('parallel');
    const before = ctx.stripe.charges.length;
    await ctx.db.case.update({ where: { id: p.id }, data: { status: 'approved' } });
    const { PaymentsService } = await import('../src/modules/payments/payments.service');
    await Promise.all(Array.from({ length: 6 }, () => ctx.app.get(PaymentsService, { strict: false }).charge(p.id)));
    expect(ctx.stripe.charges.length).toBe(before + 1);
    expect((await row(p.caseId)).subscription!.payments).toHaveLength(1);
  });
  it('records a full refund', async () => {
    const paid = await ctx.db.payment.findFirstOrThrow({ where: { status: 'succeeded' } });
    await stripeEvent(ctx, 'charge.refunded', { refunded: true, payment_intent: paid.stripePaymentIntentId });
    expect((await ctx.db.payment.findUniqueOrThrow({ where: { id: paid.id } })).status).toBe('refunded');
  });
});

describe('webhooks', () => {
  it('refuse a wrong signature', async () => {
    expect((await mdiEvent(ctx, { event_type: 'x' }, 'wrong')).status).toBe(401);
    expect((await stripeEvent(ctx, 'x', {}, 'evt_bad', 'whsec_wrong')).status).toBe(400);
  });
  it('store a repeated event once, encrypted', async () => {
    for (let i = 0; i < 3; i++) expect((await stripeEvent(ctx, 'customer.created', { email: 'hidden@patients.test' }, 'evt_same')).status).toBe(200);
    const rows = await ctx.db.webhookEvent.findMany({ where: { externalId: 'evt_same' } });
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows)).not.toContain('hidden@');
  });
  it('checks every open case when a notice has no ID', async () => {
    const p = await patient('noid');
    ctx.mdi.setStatus(p.remote, 'assigned');
    await mdiEvent(ctx, { event_type: 'case_assigned' });
    expect((await row(p.caseId)).status).toBe('assigned');
  });
});

it('collects a requested document and passes it on', async () => {
  const p = await patient('document');
  await mdiEvent(ctx, { event_type: 'intro_video_requested', case_id: p.remote.case_id });
  await mdiEvent(ctx, { event_type: 'intro_video_requested', case_id: p.remote.case_id, again: 1 });
  const { requests } = (await p.b.get('/me/documents')).body.data;
  expect(requests).toHaveLength(1);
  const f = await p.b.upload('document-request');
  const path = `/me/document-requests/${requests[0].id}/submissions`;
  const { b: other } = await member(ctx, 'nosy@patients.test');
  expect((await other.post(path, { fileId: f.body.data.id })).status).toBe(404);
  expect((await p.b.post(path, { fileId: f.body.data.id })).status).toBe(200);
  expect((await p.b.post(path, { fileId: f.body.data.id })).status).toBe(409);
  await ctx.jobs.drain();
  expect(ctx.mdi.calls.some((c) => c.method === 'PATCH' && c.path === `/partner/patients/${p.mdiPatient}` && c.body.intro_video_id)).toBe(true);
  expect((await p.b.get('/me/case')).body.data.tasks).toEqual([]);
});

it('gives a video link where a live visit is required', async () => {
  const state = (await ctx.db.state.findFirst({ where: { available: true, requiresVideoVisit: true } }))!;
  const p = await patient('video', { stateCode: state.code });
  expect((await p.b.get('/me/case')).body.data).toMatchObject({ videoVisit: true, tasks: [{ kind: 'video' }] });
  expect((await p.b.post('/me/case/video-link')).body.data.url).toBe('https://video.example/visit');
  const other = await patient('novideo');
  expect((await other.b.post('/me/case/video-link')).status).toBe(404);
});

describe('clinician messages', () => {
  it('go both ways without duplicates', async () => {
    const p = await patient('chat');
    ctx.mdi.messages = [{ id: 'm1', text: 'Hello from your clinician', user_type: 'clinician', user_name: 'Dana Sample', created_at: new Date(Date.now() - 60_000).toISOString() }];
    await mdiEvent(ctx, { event_type: 'message_created', patient_id: p.mdiPatient });
    const [t] = (await p.b.get('/me/threads')).body.data;
    expect(t).toMatchObject({ inbox: 'clinician', unread: 1 });
    expect(JSON.stringify(ctx.mail)).not.toContain('Hello from your clinician');
    expect((await p.b.post(`/me/threads/${t.id}/messages`, { body: 'Thank you' })).status).toBe(201);
    await ctx.jobs.drain();
    await mdiEvent(ctx, { event_type: 'message_created', patient_id: p.mdiPatient, n: 2 });
    const [after] = (await p.b.get('/me/threads')).body.data;
    expect(after.messages.map((m: any) => m.body)).toEqual(['Hello from your clinician', 'Thank you']);
    const mine = after.messages[1].id;
    expect((await p.b.del(`/me/messages/${mine}`)).body.error.code).toBe('ALREADY_DELIVERED');
    ctx.mdi.fail = [{ match: /POST .*messages$/, status: 0, times: 1 }];
    await p.b.post(`/me/threads/${t.id}/messages`, { body: 'Did this arrive?' });
    await ctx.jobs.drain();
    expect(ctx.mdi.messages.filter((m) => m.text === 'Did this arrive?')).toHaveLength(1);
    expect(ctx.mail.some((m) => /may not have reached/.test(m.subject))).toBe(true);
    ctx.mdi.messages = [];
  });
});
