import { ANSWERS, admin, Browser, Ctx, member, saveCard, start } from './harness';

let ctx: Ctx;
let b: Browser;
let caseId: string;
beforeAll(async () => {
  ctx = await start('admin', 6);
  ({ b } = await admin(ctx));
  ({ caseId } = await member(ctx, 'first@patients.test', { answers: ANSWERS.map((a) => (a.questionId === 'thyroid-history' ? { ...a, value: 'not-sure' } : a)) }));
  await member(ctx, 'second@patients.test', { stateCode: 'CA', details: { firstName: 'Taylor', lastName: 'Other' } });
});
afterAll(() => ctx.close());

it('lists, searches and pages patients', async () => {
  const all = await b.get('/admin/patients?pageSize=1');
  expect(all.body.meta).toEqual({ page: 1, pageSize: 1, total: 2 });
  expect(all.body.data).toHaveLength(1);
  const found = await b.get('/admin/patients?q=taylor%20OTHER');
  expect(found.body.data.map((p: any) => p.email)).toEqual(['second@patients.test']);
  expect((await b.get('/admin/patients?q=%25')).body.data).toEqual([]);
  expect((await b.get('/admin/patients?status=x')).status).toBe(422);
  expect((await b.get('/admin/patients?pageSize=100000')).status).toBe(422);
  const detail = await b.get(`/admin/patients/${found.body.data[0].id}`);
  expect(detail.body.data).toMatchObject({ allergies: 'Penicillin', gender: 'Female (2)' });
  expect(detail.body.data.vitals).toContain('BP 124/78');
  expect((await b.get('/admin/patients/00000000-0000-4000-8000-000000000000')).status).toBe(404);
});

it('lists and opens cases', async () => {
  const r = await b.get('/admin/cases?state=CA');
  expect(r.body.data.cases).toHaveLength(1);
  expect(r.body.data.counts[0]).toEqual({ label: 'All', value: 'all', count: 2 });
  const c = (await b.get(`/admin/cases/${caseId}`)).body.data;
  expect(c.criticalAnswers).toHaveLength(1);
  expect(c.medications).toContain('Lisinopril');
  for (const id of ['CRX-1', 'x', 'CRX-99999999999999']) expect((await b.get(`/admin/cases/${id}`)).status).toBe(404);
});

it('sends a refused case again after it is fixed', async () => {
  expect((await b.post(`/admin/cases/${caseId}/resend`)).status).toBe(409);
  await saveCard(ctx, caseId); // no MDI offering is linked yet
  expect((await b.get(`/admin/cases/${caseId}`)).body.data.carePlatform).toMatchObject({ state: 'failed', problem: expect.stringContaining('offering') });
  await ctx.db.product.updateMany({ data: { mdiOfferingId: '11111111-1111-4111-8111-111111111111' } });
  expect((await b.post(`/admin/cases/${caseId}/resend`)).status).toBe(200);
  await ctx.jobs.drain();
  expect((await b.get(`/admin/cases/${caseId}`)).body.data.carePlatform.state).toBe('synced');
});

it('saves settings', async () => {
  const n = { emailPatientOnMessage: false, emailSupportOnInternal: true, smsPatients: false };
  expect((await b.put('/admin/settings/notifications', n)).body.data).toEqual(n);
  expect((await b.get('/admin/settings/notifications')).body.data).toEqual(n);
  const e = { customerSupport: 'help@clinicsrx.test', operationsSupport: '', escalationSupport: 'urgent@clinicsrx.test' };
  expect((await b.put('/admin/settings/support-emails', e)).body.data).toEqual(e);
  expect((await b.get('/admin/settings/support-emails')).body.data).toEqual(e);
  expect((await b.put('/admin/settings/support-emails', { ...e, customerSupport: '' })).status).toBe(422);
});

it('records who read what, in a log that cannot be changed', async () => {
  const actions = (await ctx.db.auditLog.findMany()).map((a) => `${a.action} ${a.entity}`);
  expect(actions).toEqual(expect.arrayContaining(['admin-sign-in user', 'list patient', 'read patient', 'list case', 'read case', 'resend case', 'update settings']));
  await expect(ctx.db.auditLog.updateMany({ data: { action: 'x' } })).rejects.toThrow();
  await expect(ctx.db.auditLog.deleteMany()).rejects.toThrow();
  await expect(ctx.db.caseStatusHistory.deleteMany()).rejects.toThrow();
});
