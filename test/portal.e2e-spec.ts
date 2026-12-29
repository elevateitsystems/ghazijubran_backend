import { admin, Browser, Ctx, member, start } from './harness';

let ctx: Ctx;
beforeAll(async () => { ctx = await start('portal', 5); });
afterAll(() => ctx.close());
const address = { line1: '9 New St', line2: '', city: 'Tampa', state: 'FL', zip: '33601' };

describe('profile', () => {
  it('changes the email only after the new address is confirmed', async () => {
    const { b, caseId } = await member(ctx, 'before@patients.test');
    expect(caseId).toBeTruthy();
    const other = new Browser(ctx);
    other.cookies = new Map(b.cookies);
    const r = await b.patch('/me/profile', { firstName: 'New', lastName: 'Name', email: 'after@patients.test', address });
    expect(r.body.data).toMatchObject({ firstName: 'New', email: 'before@patients.test', pendingEmail: 'after@patients.test', address: { city: 'Tampa' } });
    await ctx.jobs.drain();
    const code = ctx.mail.find((m) => m.to === 'after@patients.test' && m.code)!.code!;
    // The change code is not a sign-in code.
    expect((await new Browser(ctx).post('/auth/otp/verify', { email: 'after@patients.test', code })).status).toBe(401);
    expect((await b.post('/me/email/confirm', { code: code === '000000' ? '111111' : '000000' })).status).toBe(401);
    expect((await b.post('/me/email/confirm', { code })).body.data.email).toBe('after@patients.test');
    await ctx.jobs.drain();
    expect(ctx.mail.some((m) => m.to === 'before@patients.test' && /was changed/.test(m.subject))).toBe(true);
  });
  it('protects identity fields, other accounts and unknown fields', async () => {
    const { b } = await member(ctx, 'fixed@patients.test');
    const ok = { firstName: 'Sample', lastName: 'Patient', email: 'fixed@patients.test', address };
    expect((await b.patch('/me/profile', { ...ok, dateOfBirth: '1999-01-01' })).body.error.fields).toHaveProperty('dateOfBirth');
    expect((await b.patch('/me/profile', { ...ok, email: 'after@patients.test' })).status).toBe(409);
    await b.patch('/me/profile', { ...ok, role: 'admin', idVerificationStatus: 'verified', status: 'inactive' });
    const u = await ctx.db.user.findUniqueOrThrow({ where: { email: 'fixed@patients.test' }, include: { patient: true } });
    expect([u.role, u.patient!.idVerificationStatus, u.patient!.status]).toEqual(['member', 'pending', 'active']);
  });
});

it('keeps every patient separate', async () => {
  const { b: a } = await member(ctx, 'a@patients.test');
  const { b: b } = await member(ctx, 'b@patients.test');
  const t = (await a.post('/me/threads', { inbox: 'support', body: 'Only for me' })).body.data;
  const f = (await a.upload('message-attachment')).body.data.id;
  const msg = (await a.post(`/me/threads/${t.id}/messages`, { fileIds: [f] })).body.data;
  expect(msg.attachments).toHaveLength(1);
  expect((await a.get(`/me/attachments/${f}/download`)).status).toBe(200);
  for (const r of [await b.post(`/me/threads/${t.id}/messages`, { body: 'x' }), await b.post(`/me/threads/${t.id}/read`), await b.del(`/me/messages/${msg.id}`), await b.get(`/me/attachments/${f}/download`)]) expect(r.status).toBe(404);
  const stolen = (await a.upload('message-attachment')).body.data.id;
  expect((await b.post('/me/threads', { inbox: 'support', body: 'x', fileIds: [stolen] })).status).toBe(422);
  expect((await b.get('/me/threads')).body.data).toEqual([]);
  expect(JSON.stringify(await ctx.db.message.findMany())).not.toContain('Only for me');
});

describe('messages', () => {
  it('can be read, answered and deleted for a short time', async () => {
    const { b } = await member(ctx, 'msg@patients.test');
    const { b: staff } = await admin(ctx);
    expect((await b.post('/me/threads', { inbox: 'clinician', body: 'x' })).status).toBe(422);
    expect((await b.post('/me/threads', { inbox: 'support', body: ' ' })).status).toBe(422);
    const t = (await b.post('/me/threads', { inbox: 'support', body: 'Where is my order?' })).body.data;
    const row = async () => (await staff.get('/admin/support/conversations')).body.data.find((x: any) => x.id === t.id);
    expect(await row()).toMatchObject({ unread: true, patientName: 'Sample Patient' });
    expect((await staff.post(`/admin/support/conversations/${t.id}/read`)).status).toBe(204);
    expect((await row()).unread).toBe(false);
    expect((await staff.post(`/admin/support/conversations/${t.id}/messages`, { body: 'On its way' })).status).toBe(201);
    expect((await b.get('/me/unread-count')).body.data.count).toBe(1);
    const [mine, reply] = (await b.get('/me/threads')).body.data[0].messages;
    expect([mine.receipt, reply.author]).toEqual(['read', 'support']);
    expect((await b.post(`/me/threads/${t.id}/read`)).status).toBe(204);
    expect((await b.get('/me/unread-count')).body.data.count).toBe(0);
    expect((await b.del(`/me/messages/${reply.id}`)).status).toBe(403);
    expect((await b.del(`/me/messages/${mine.id}`)).status).toBe(204);
    expect(await ctx.db.message.count({ where: { id: mine.id } })).toBe(1); // hidden, not erased
    const late = (await b.post(`/me/threads/${t.id}/messages`, { body: 'Late' })).body.data;
    await ctx.db.message.update({ where: { id: late.id }, data: { sentAt: new Date(Date.now() - 16 * 60_000) } });
    expect((await b.del(`/me/messages/${late.id}`)).status).toBe(409);
  });
});

describe('plan and refills', () => {
  async function active(name: string, refillsRemaining = 1) {
    const m = await member(ctx, `${name}@patients.test`);
    const c = await ctx.db.case.findUniqueOrThrow({ where: { number: Number(m.caseId.slice(4)) } });
    await ctx.db.subscription.update({ where: { caseId: c.id }, data: { status: 'active', startedOn: new Date('2026-12-01'), renewsOn: new Date('2027-06-01') } });
    const rx = await ctx.db.prescription.create({ data: { mdiId: name, caseId: c.id, patientId: c.patientId, name: 'Rx', pharmacy: 'P', directions: 'D', quantity: '1', daysSupply: '28 days', refillsRemaining, image: '' } });
    return { ...m, rx: rx.id };
  }
  it('takes one pause and one cancellation request, and staff resolve them', async () => {
    const { b } = await active('plan');
    expect((await b.get('/me/subscription')).body.data).toMatchObject({ status: 'active', renewsOn: '2027-06-01' });
    expect((await b.post('/me/subscription/pause', { months: 4 })).status).toBe(422);
    const two = await Promise.all([b.post('/me/subscription/pause', { months: 2 }), b.post('/me/subscription/pause', { months: 2 })]);
    expect(two.map((r) => r.status)).toEqual([200, 200]);
    expect(two[0].body.data.requestId).toBe(two[1].body.data.requestId);
    expect((await b.post('/me/subscription/cancel', { reason: 'no' })).status).toBe(422);
    const cancel = (await b.post('/me/subscription/cancel', { reason: 'Moving abroad' })).body.data.requestId;
    const { b: staff } = await admin(ctx, 'plans@clinicsrx.test');
    expect((await staff.get('/admin/subscription-requests')).body.data.length).toBe(2);
    expect((await staff.post(`/admin/subscription-requests/${cancel}/resolve`, { outcome: 'done' })).status).toBe(200);
    expect((await staff.post(`/admin/subscription-requests/${cancel}/resolve`, { outcome: 'done' })).status).toBe(409);
    expect((await b.get('/me/subscription')).body.data.status).toBe('cancelled');
  });
  it('takes one refill check-in at a time and flags side effects', async () => {
    const { b, rx, caseId } = await active('refill');
    const body = { prescriptionId: rx, weight: '180', sideEffects: 'significant', sideEffectDetails: 'Strong nausea every day', adherence: 'most', confirm: true };
    expect((await b.post('/me/refill-requests', { ...body, sideEffectDetails: 'bad' })).status).toBe(422);
    const two = await Promise.all([b.post('/me/refill-requests', body), b.post('/me/refill-requests', body)]);
    expect(two.map((r) => r.status).sort()).toEqual([201, 409]);
    await ctx.jobs.drain();
    const urgent = ctx.mail.filter((m) => m.subject.startsWith('URGENT'));
    expect(urgent).toHaveLength(1);
    expect(JSON.stringify(urgent)).not.toContain('nausea');
    const { b: staff } = await admin(ctx, 'refills@clinicsrx.test');
    expect((await staff.get(`/admin/cases/${caseId}`)).body.data.refillRequests[0]).toMatchObject({ urgent: true, sideEffectDetails: 'Strong nausea every day' });
    const other = await active('refill2', 0);
    expect((await other.b.post('/me/refill-requests', body)).status).toBe(404);
    expect((await other.b.post('/me/refill-requests', { ...body, prescriptionId: other.rx })).status).toBe(409);
  });
});
