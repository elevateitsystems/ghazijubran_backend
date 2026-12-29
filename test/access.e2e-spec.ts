import { RequestMethod } from '@nestjs/common';
import { ModulesContainer } from '@nestjs/core';
import { ACCESS } from '../src/common/access';
import { admin, Browser, Ctx, member, signIn, start, submitIntake } from './harness';

let ctx: Ctx;
beforeAll(async () => { ctx = await start('access', 1); });
afterAll(() => ctx.close());

function routes() {
  const out: { method: string; path: string; level?: string }[] = [];
  for (const m of ctx.app.get(ModulesContainer).values())
    for (const { metatype } of m.controllers.values()) {
      const cls = metatype as any;
      if (!cls?.prototype) continue;
      const base = Reflect.getMetadata('path', cls);
      for (const name of Object.getOwnPropertyNames(cls.prototype)) {
        if (name === 'constructor') continue;
        const f = cls.prototype[name];
        const path = typeof f === 'function' && Reflect.getMetadata('path', f);
        if (path === undefined || path === false) continue;
        out.push({
          method: RequestMethod[Reflect.getMetadata('method', f)].toLowerCase(),
          path: `/${base}/${path}`.replace(/\/+/g, '/').replace(/(.)\/$/, '$1').replace(':id', '00000000-0000-4000-8000-000000000000').replace(':slug', 'x'),
          level: Reflect.getMetadata(ACCESS, f) ?? Reflect.getMetadata(ACCESS, cls),
        });
      }
    }
  return out;
}

it('gives every route an access level and enforces it for every role', async () => {
  const all = routes();
  expect(all.length).toBeGreaterThan(55);
  expect(all.filter((r) => !r.level)).toEqual([]);
  const { b: m } = await member(ctx, 'role@patients.test');
  const { b: a } = await admin(ctx);
  const anon = new Browser(ctx);
  const wrong: string[] = [];
  const call = (b: Browser, r: { method: string; path: string }) => b.send(r.method as never, r.path, r.method === 'get' ? undefined : {});
  for (const r of all) {
    const expectStatus = async (b: Browser, who: string, status: number) => {
      const s = (await call(b, r)).status;
      if (s !== status) wrong.push(`${who} ${r.method} ${r.path}: ${s}, expected ${status}`);
    };
    if (['member', 'admin', 'admin-pending', 'session'].includes(r.level!)) await expectStatus(anon, 'anonymous', 401);
    if (r.level === 'admin') await expectStatus(m, 'member', 403);
    if (r.level === 'admin-pending') await expectStatus(m, 'member', 401);
    if (r.level === 'member') await expectStatus(a, 'admin', 403);
  }
  expect(wrong).toEqual([]);
});

it('needs the CSRF token and an allowed origin', async () => {
  const { b } = await member(ctx, 'csrf@patients.test');
  const body = { email: true, sms: false, reminders: true };
  const token = b.cookies.get('crx_csrf')!;
  b.cookies.delete('crx_csrf');
  const r = await b.patch('/me/preferences', body);
  expect([r.status, r.body.error.code]).toEqual([403, 'CSRF_FAILED']);
  expect((await b.send('patch', '/me/preferences', body, { 'X-CSRF-Token': 'x'.repeat(token.length) })).status).toBe(403);
  expect((await b.send('patch', '/me/preferences', body, { 'X-CSRF-Token': token, Origin: 'https://evil.test' })).status).toBe(403);
  expect((await b.send('patch', '/me/preferences', body, { 'X-CSRF-Token': token })).status).toBe(200);
  const evil = await b.get('/me/profile', { Origin: 'https://evil.test' });
  expect(evil.headers['access-control-allow-origin']).not.toBe('https://evil.test');
});

describe('patient sign-in', () => {
  it('signs in, sets safe cookies, and signs out', async () => {
    await submitIntake(ctx, 'otp@patients.test');
    const b = new Browser(ctx);
    const known = await b.post('/auth/otp/request', { email: 'OTP@patients.test ' });
    const unknown = await b.post('/auth/otp/request', { email: 'nobody@patients.test' });
    expect(known.status).toBe(202);
    expect(unknown.body).toEqual(known.body);
    expect(JSON.stringify(known.body)).not.toMatch(/\d{6}/);
    await ctx.jobs.drain();
    expect(ctx.mail.some((m) => m.to === 'nobody@patients.test')).toBe(false);
    const code = ctx.mail.filter((m) => m.code && m.to === 'otp@patients.test').at(-1)!.code!;
    expect(JSON.stringify(await ctx.db.otpCode.findMany())).not.toContain(code);
    const r = await b.post('/auth/otp/verify', { email: 'otp@patients.test', code });
    expect(r.status).toBe(200);
    const cookie = (r.headers['set-cookie'] as unknown as string[]).find((c) => c.startsWith('crx_session'))!;
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Lax/);
    const session = b.cookies.get('crx_session')!;
    expect(JSON.stringify(await ctx.db.session.findMany())).not.toContain(session);
    expect((await b.get('/auth/session')).body.data).toMatchObject({ email: 'otp@patients.test', role: 'member', firstName: 'Sample' });
    // A code works once.
    expect((await new Browser(ctx).post('/auth/otp/verify', { email: 'otp@patients.test', code })).status).toBe(401);
    expect((await b.post('/auth/logout')).status).toBe(204);
    b.cookies.set('crx_session', session);
    expect((await b.get('/me/profile')).status).toBe(401);
  });

  it('stops guessing after five tries, even with the right code', async () => {
    await submitIntake(ctx, 'guess@patients.test');
    await new Browser(ctx).post('/auth/otp/request', { email: 'guess@patients.test' });
    await ctx.jobs.drain();
    const code = ctx.mail.filter((m) => m.to === 'guess@patients.test' && m.code).at(-1)!.code!;
    const bad = code === '000000' ? '111111' : '000000';
    const tries = await Promise.all(Array.from({ length: 5 }, () => new Browser(ctx).post('/auth/otp/verify', { email: 'guess@patients.test', code: bad })));
    expect(tries.map((t) => t.status)).toEqual([401, 401, 401, 401, 401]);
    expect((await new Browser(ctx).post('/auth/otp/verify', { email: 'guess@patients.test', code })).status).toBe(401);
    for (let i = 0; i < 4; i++) await new Browser(ctx).post('/auth/otp/verify', { email: 'guess@patients.test', code: bad });
    const r = await new Browser(ctx).post('/auth/otp/verify', { email: 'guess@patients.test', code });
    expect([r.status, r.body.error.code]).toEqual([429, 'TOO_MANY_ATTEMPTS']);
  });

  it('rejects an expired code and an expired session', async () => {
    await submitIntake(ctx, 'old@patients.test');
    const b = await signIn(ctx, 'old@patients.test');
    await ctx.db.session.updateMany({ where: { user: { email: 'old@patients.test' } }, data: { expiresAt: new Date(0) } });
    expect((await b.get('/me/profile')).status).toBe(401);
    await b.post('/auth/otp/request', { email: 'old@patients.test' });
    await ctx.jobs.drain();
    const code = ctx.mail.filter((m) => m.to === 'old@patients.test' && m.code).at(-1)!.code!;
    await ctx.db.otpCode.updateMany({ where: { email: 'old@patients.test' }, data: { expiresAt: new Date(0) } });
    expect((await b.post('/auth/otp/verify', { email: 'old@patients.test', code })).body.error.code).toBe('CODE_EXPIRED');
  });

  it('limits how many codes one address can be sent', async () => {
    const s: number[] = [];
    for (let i = 0; i < 6; i++) s.push((await new Browser(ctx).post('/auth/otp/request', { email: 'spam@patients.test' })).status);
    expect(s).toEqual([202, 202, 202, 202, 202, 429]);
  });
});

describe('staff sign-in', () => {
  it('needs both factors, and each code works once', async () => {
    const { secret } = await admin(ctx, 'two@clinicsrx.test');
    const { totpAt } = await import('../src/common/crypto');
    const b = new Browser(ctx);
    expect((await b.post('/admin/auth/login', { email: 'two@clinicsrx.test', password: 'wrong' })).status).toBe(401);
    const login = await b.post('/admin/auth/login', { email: 'two@clinicsrx.test', password: 'a-long-password-1' });
    expect(login.body.data.next).toBe('totp-verify');
    expect((await b.get('/admin/patients')).status).toBe(401);
    expect((await b.get('/auth/session')).status).toBe(401);
    expect((await b.post('/admin/auth/totp/setup')).status).toBe(409); // cannot replace the second factor with only a password
    const step = Math.floor(Date.now() / 30000);
    expect((await b.post('/admin/auth/totp/verify', { code: totpAt(secret, step - 1) })).status).toBe(401); // older than the one already used
    expect((await b.post('/admin/auth/totp/verify', { code: totpAt(secret, step + 1) })).status).toBe(200);
    expect((await b.get('/admin/patients')).status).toBe(200);
    expect(JSON.stringify(await ctx.db.user.findMany())).not.toContain(secret);
  });
  it('gives staff no email-code shortcut and locks after five bad passwords', async () => {
    await admin(ctx, 'lock@clinicsrx.test');
    const before = ctx.mail.length;
    await new Browser(ctx).post('/auth/otp/request', { email: 'lock@clinicsrx.test' });
    await ctx.jobs.drain();
    expect(ctx.mail.length).toBe(before);
    const b = new Browser(ctx);
    for (let i = 0; i < 5; i++) await b.post('/admin/auth/login', { email: 'lock@clinicsrx.test', password: 'bad' });
    expect((await b.post('/admin/auth/login', { email: 'lock@clinicsrx.test', password: 'a-long-password-1' })).status).toBe(429);
  });
});

it('answers errors in one format without internal details', async () => {
  const b = new Browser(ctx);
  expect((await b.get('/nope')).body).toEqual({ error: { code: 'NOT_FOUND', message: 'Not found.' } });
  const bad = await b.send('post', '/auth/otp/request', '{"email":' as never, { 'Content-Type': 'application/json' });
  expect([bad.status, bad.body.error.code]).toEqual([400, 'BAD_REQUEST']);
  const invalid = await b.post('/auth/otp/request', { email: { $ne: 1 } });
  expect([invalid.status, Object.keys(invalid.body.error.fields)]).toEqual([422, ['email']]);
  const r = await b.get('/health');
  expect(r.status).toBe(200);
  expect(r.headers['x-powered-by']).toBeUndefined();
  expect(r.headers['x-content-type-options']).toBe('nosniff');
});
