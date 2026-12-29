import { Browser, Ctx, intakeBody, member, PDF, PNG, start, submitIntake, ANSWERS } from './harness';

let ctx: Ctx;
beforeAll(async () => { ctx = await start('intake', 3); });
afterAll(() => ctx.close());
const field = async (over: any, email = 'x@patients.test') => {
  const { r } = await submitIntake(ctx, email, over);
  return [r.status, r.body.error?.code, ...Object.keys(r.body.error?.fields ?? {})];
};

it('checks eligibility by state and age', async () => {
  const b = new Browser(ctx);
  const ask = async (stateCode: string, dateOfBirth: string) => (await b.post('/intake/eligibility', { stateCode, dateOfBirth })).body;
  expect((await ask('FL', '1986-04-12')).data).toEqual({ eligible: true, reason: null, requiresVideoVisit: false });
  expect((await ask('FL', `${new Date().getUTCFullYear() - 10}-01-01`)).data.reason).toBe('age');
  const closed = await ctx.db.state.findFirst({ where: { available: false } });
  if (closed) expect((await ask(closed.code, '1986-04-12')).data.reason).toBe('state');
  expect((await ask('ZZ', '1986-04-12')).error.fields).toHaveProperty('stateCode');
  expect((await ask('FL', '1986-02-30')).error.fields).toHaveProperty('dateOfBirth');
  const q = await b.get('/intake/questionnaire?goal=weight-management');
  expect(JSON.stringify(q.body.data)).toContain('thyroid-history');
});

it('saves a visit, uses our own prices and encrypts health details', async () => {
  const { r } = await submitIntake(ctx, 'new@patients.test');
  expect(r.status).toBe(201);
  const price = await ctx.db.planPrice.findFirstOrThrow({ where: { productSlug: 'compounded-semaglutide', months: 6 } });
  expect(r.body.data).toMatchObject({ status: 'created', payment: { required: true, dueOnApproval: (price.monthlyPriceCents * 6) / 100 } });
  expect(r.body.data.payment.clientSecret).toMatch(/^secret_/);
  expect(r.body.data.caseId).toMatch(/^CRX-\d+$/);
  await ctx.jobs.drain();
  const stored = JSON.stringify([await ctx.db.intake.findMany(), await ctx.db.patientProfile.findMany(), await ctx.db.case.findMany()]);
  expect(stored).not.toMatch(/Lisinopril|Penicillin|hypertension/);
  expect(ctx.stripe.charges).toHaveLength(0); // nothing is charged at intake
  expect(ctx.mdi.count(/POST .*cases$/)).toBe(0); // not sent before a card is saved
  expect(JSON.stringify(ctx.mail)).not.toMatch(/Semaglutide|Lisinopril/i);
});

it('refuses bad input before anything is stored', async () => {
  const before = await ctx.db.user.count();
  expect(await field({ consents: { terms: false } })).toEqual([422, 'VALIDATION_ERROR', 'consents.terms']);
  expect(await field({ selection: { months: 5 } })).toEqual([422, 'VALIDATION_ERROR', 'selection.months']);
  expect(await field({ selection: { productSlug: 'nope' } })).toEqual([422, 'VALIDATION_ERROR', 'selection.productSlug']);
  expect(await field({ goal: 'sexual-health' })).toEqual([422, 'VALIDATION_ERROR', 'selection.productSlug']);
  expect(await field({ health: { bpSystolic: '' } })).toEqual([422, 'VALIDATION_ERROR', 'health.bpSystolic']);
  expect(await field({ details: { zip: '1', phone: '12' } })).toEqual([422, 'VALIDATION_ERROR', 'details.phone', 'details.zip']);
  expect(await field({ questionnaireVersion: 99 })).toEqual([409, 'QUESTIONNAIRE_CHANGED']);
  expect(await field({ answers: ANSWERS.slice(1) })).toEqual([422, 'VALIDATION_ERROR', 'answers.thyroid-history']);
  expect(await field({ answers: ANSWERS.map((a) => (a.questionId === 'thyroid-history' ? { ...a, value: 'yes' } : a)) })).toEqual([409, 'CRITICAL_ANSWER']);
  expect(await field({ dateOfBirth: `${new Date().getUTCFullYear() - 10}-01-01` })).toEqual([409, 'NOT_ELIGIBLE']);
  expect(await ctx.db.user.count()).toBe(before);
});

it('repeats safely with an idempotency key', async () => {
  const b = new Browser(ctx);
  const id = (await b.upload('intake-id')).body.data.id;
  const key = { 'Idempotency-Key': 'aaaaaaaa-0000-4000-8000-000000000001' };
  const body = intakeBody(id, 'twice@patients.test');
  const two = await Promise.all([b.post('/intake/submissions', body, key), b.post('/intake/submissions', body, key)]);
  const three = await b.post('/intake/submissions', body, key);
  expect([...two, three].map((r) => r.status)).toEqual([201, 201, 201]);
  expect(new Set([...two, three].map((r) => r.body.data.caseId)).size).toBe(1);
  expect(await ctx.db.case.count({ where: { patient: { user: { email: 'twice@patients.test' } } } })).toBe(1);
  expect((await b.post('/intake/submissions', { ...body, stateCode: 'TX' }, key)).status).toBe(409);
});

it('never lets a stranger add to an existing account', async () => {
  const { b } = await member(ctx, 'mine@patients.test');
  const stranger = await submitIntake(ctx, 'mine@patients.test', { details: { firstName: 'Mallory' } });
  expect([stranger.r.status, stranger.r.body.error.code]).toEqual([409, 'SIGN_IN_REQUIRED']);
  expect((await b.get('/me/profile')).body.data.firstName).toBe('Sample');
  expect((await submitIntake(ctx, 'other@patients.test', {}, b)).r.body.error.fields).toHaveProperty(['details.email']);
  expect((await submitIntake(ctx, 'mine@patients.test', { dateOfBirth: '1980-01-01' }, b)).r.body.error.fields).toHaveProperty('dateOfBirth');
  expect((await submitIntake(ctx, 'mine@patients.test', {}, b)).r.status).toBe(201);
});

describe('files', () => {
  it('accepts only real files of the right kind', async () => {
    const b = new Browser(ctx);
    const ok = await b.upload('intake-id', PNG, '../../evil.exe');
    expect(ok.body.data).toMatchObject({ mimeType: 'image/png', name: 'evil.png', scanStatus: 'clean' });
    expect((await b.upload('intake-id', Buffer.from('<html><script>alert(1)</script></html>'), 'a.png')).status).toBe(415);
    expect((await b.upload('nope')).status).toBe(422);
    expect((await b.upload('message-attachment')).status).toBe(403);
    expect((await b.upload('intake-id', Buffer.concat([PNG, Buffer.alloc(11 * 1024 * 1024)]))).status).toBe(413);
  });
  it('cannot be used by someone else, twice, or for another purpose', async () => {
    const owner = new Browser(ctx);
    const id = (await owner.upload('intake-id')).body.data.id;
    const other = new Browser(ctx);
    await other.upload('intake-id'); // has an upload cookie of their own
    const thief = await other.post('/intake/submissions', intakeBody(id, 'thief@patients.test'));
    expect(thief.body.error.fields).toHaveProperty('idFileId');
    expect(await ctx.db.user.count({ where: { email: 'thief@patients.test' } })).toBe(0);
    expect((await owner.post('/intake/submissions', intakeBody(id, 'owner@patients.test'))).status).toBe(201);
    expect((await owner.post('/intake/submissions', intakeBody(id, 'owner2@patients.test'))).body.error.fields).toHaveProperty('idFileId');
    const lab = (await owner.upload('intake-lab', PDF, 'labs.pdf')).body.data.id;
    expect((await owner.post('/intake/submissions', intakeBody(lab, 'owner3@patients.test'))).body.error.fields).toHaveProperty('idFileId');
  });
  it('removes uploads nobody used', async () => {
    const id = (await new Browser(ctx).upload('intake-id')).body.data.id;
    await ctx.db.fileObject.update({ where: { id }, data: { expiresAt: new Date(0) } });
    await ctx.jobs.tick('files.cleanup');
    expect(await ctx.db.fileObject.count({ where: { id } })).toBe(0);
  });
  it('opens documents only through short-lived signed links', async () => {
    const { b } = await member(ctx, 'docs@patients.test');
    const { b: other } = await member(ctx, 'spy@patients.test');
    const [doc] = (await b.get('/me/documents')).body.data.documents;
    expect((await other.get(`/me/documents/${doc.id}/download`)).status).toBe(404);
    const { url } = (await b.get(`/me/documents/${doc.id}/download`)).body.data;
    const path = new URL(url, 'http://x').pathname.replace('/api/v1', '') + new URL(url, 'http://x').search;
    const file = await b.get(path);
    expect(file.status).toBe(200);
    expect(file.headers['content-security-policy']).toContain('sandbox');
    expect((await b.get(path.replace(/sig=./, 'sig=~'))).status).toBe(404);
    expect((await b.get(path.replace(/exp=\d+/, 'exp=9999999999'))).status).toBe(404);
    expect(await ctx.db.auditLog.count({ where: { action: 'download', entityId: doc.id } })).toBe(1);
  });
});
