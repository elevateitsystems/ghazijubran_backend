import { createHmac, randomUUID } from 'crypto';
import { createServer, Server } from 'http';
import { AddressInfo } from 'net';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import request from 'supertest';
import Stripe from 'stripe';

export const ORIGIN = 'https://site.test';
export const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64)]);
export const PDF = Buffer.from('%PDF-1.7\n' + 'x'.repeat(64));

/** A small stand-in for the MD Integrations API that remembers what it was sent. */
export class FakeMdi {
  server!: Server;
  calls: { method: string; path: string; body: any }[] = [];
  cases = new Map<string, any>();
  messages: any[] = [];
  patient: any = {};
  /** Answer the next matching call with this status instead (0 = do the work, then drop the connection). */
  fail: { match: RegExp; status: number; times: number }[] = [];

  async start() {
    this.server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        const raw = Buffer.concat(chunks).toString();
        const json = req.headers['content-type']?.includes('json');
        const path = req.url!.replace('/v1', '');
        const body = json && raw ? JSON.parse(raw) : raw ? '(file)' : undefined;
        this.calls.push({ method: req.method!, path, body });
        const f = this.fail.find((x) => x.times > 0 && x.match.test(`${req.method} ${path}`));
        if (f) f.times--;
        if (f?.status) return void res.writeHead(f.status, { 'content-type': 'application/json' }).end(JSON.stringify({ message: 'no', errors: { email: ['patient@secret.example is bad'] } }));
        const [status, out] = this.route(req.method!, path.split('?')[0], body);
        if (f) return void req.socket.destroy();
        res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(out));
      });
    });
    await new Promise<void>((ok) => this.server.listen(0, '127.0.0.1', ok));
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}/v1`;
  }

  route(method: string, path: string, body: any): [number, any] {
    if (path === '/partner/auth/token') return [200, { access_token: 'tok', token_type: 'Bearer', expires_in: 3600 }];
    if (path === '/partner/files') return [200, { file_id: randomUUID() }];
    if (method === 'POST' && path === '/partner/patients') return [200, { patient_id: randomUUID() }];
    if (method === 'PATCH') return [200, {}];
    if (method === 'POST' && path === '/partner/cases') {
      const c = { case_id: randomUUID(), external_id: body.external_id, statuses: [{ name: 'created', created_at: '2026-01-01T00:00:00Z' }], rx: [], orders: [], notes: [] };
      this.cases.set(c.case_id, c);
      return [200, c];
    }
    let m = /by-external-id\/(.+)$/.exec(path);
    if (m) {
      const c = [...this.cases.values()].find((x) => x.external_id === m![1]);
      return c ? [200, c] : [404, {}];
    }
    m = /^\/partner\/patients\/([^/]+)\/messages$/.exec(path);
    if (m && method === 'GET') return [200, this.messages];
    if (m) {
      const x = { id: randomUUID(), text: body.text, user_type: 'patient', created_at: new Date().toISOString() };
      this.messages.push(x);
      return [200, x];
    }
    m = /^\/partner\/cases\/([^/]+)(\/.*)?$/.exec(path);
    const c = m && this.cases.get(m[1]);
    if (!c) return [404, {}];
    switch (m![2]) {
      case undefined: return [200, { case_id: c.case_id, case_assignment: c.clinician ? { clinician: c.clinician } : null, patient: this.patient, is_sync: false }];
      case '/statuses': return [200, c.statuses];
      case '/prescriptions': return [200, c.rx];
      case '/orders': return [200, [{ orders: c.orders }]];
      case '/notes': return [200, c.notes];
      case '/video-consult/link': return [200, { video_consult_url: 'https://video.example/visit' }];
      default: return [200, {}];
    }
  }
  setStatus(c: any, name: string, extra: object = {}) {
    c.statuses.push({ name, created_at: new Date(Date.UTC(2026, 0, 2, 0, c.statuses.length)).toISOString(), ...extra });
  }
  count(match: RegExp) {
    return this.calls.filter((c) => match.test(`${c.method} ${c.path}`)).length;
  }
}

export class FakeStripe {
  decline = false;
  intents = new Map<string, any>();
  charges: any[] = [];
  private keys = new Map<string, any>();
  private once(key: string, make: () => any) {
    if (!this.keys.has(key)) this.keys.set(key, make());
    return this.keys.get(key);
  }
  api = {
    customers: { create: async (b: any, o: any) => this.once(o.idempotencyKey, () => ({ id: `cus_${randomUUID()}`, ...b })) },
    setupIntents: {
      create: async (b: any, o: any) => this.once(o.idempotencyKey, () => {
        const i = { id: `seti_${randomUUID()}`, status: 'requires_payment_method', client_secret: `secret_${randomUUID()}`, ...b };
        this.intents.set(i.id, i);
        return i;
      }),
      retrieve: async (id: string) => this.intents.get(id),
    },
    paymentIntents: {
      create: async (b: any, o: any) => {
        const i = this.once(o.idempotencyKey, () => {
          const x = { id: `pi_${randomUUID()}`, ...b, status: this.decline ? 'requires_payment_method' : 'succeeded' };
          this.charges.push(x);
          this.intents.set(x.id, x);
          return x;
        });
        if (i.status !== 'succeeded') throw new Stripe.errors.StripeCardError({ type: 'card_error', code: 'card_declined', message: 'declined', payment_intent: i } as never);
        return i;
      },
      retrieve: async (id: string) => this.intents.get(id),
    },
    webhooks: new Stripe('sk_test_fake').webhooks,
  };
}

export interface Ctx {
  url: string;
  app: NestExpressApplication;
  db: PrismaClient;
  mail: { to: string; subject: string; lines: string[]; code?: string; ics?: string }[];
  mdi: FakeMdi;
  stripe: FakeStripe;
  jobs: { drain(): Promise<void>; tick(name: string): Promise<void>; pending: { name: string; data: any }[] };
  close(): Promise<void>;
}

export async function start(name: string, redisDb: number): Promise<Ctx> {
  const url = new URL(process.env.TEST_BASE_URL!);
  url.pathname = '/postgres';
  const admin = new PrismaClient({ datasourceUrl: url.href });
  const database = `crx_test_${name}`;
  await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
  for (let i = 0; ; i++) {
    // Postgres copies a template for one caller at a time.
    try { await admin.$executeRawUnsafe(`CREATE DATABASE ${database} TEMPLATE crx_test_template`); break; }
    catch (e) { if (i > 40) throw e; await new Promise((r) => setTimeout(r, 250)); }
  }
  await admin.$disconnect();
  url.pathname = `/${database}`;
  process.env.DATABASE_URL = url.href;
  process.env.REDIS_DB = String(redisDb);
  const mdi = new FakeMdi();
  process.env.MDI_BASE_URL = await mdi.start();

  const { AppModule } = await import('../src/app.module');
  const { setupApp } = await import('../src/app.setup');
  const { JobsService } = await import('../src/jobs/jobs');
  const { MailTransport } = await import('../src/mail/mail');
  const { StripeClient } = await import('../src/modules/payments/payments.service');
  const { PrismaService } = await import('../src/prisma/prisma.service');
  const { RedisService } = await import('../src/common/redis');

  const pending: { name: string; data: any }[] = [];
  class TestJobs extends JobsService {
    async add(n: string, data = {}) { pending.push({ name: n, data: JSON.parse(JSON.stringify(data)) }); }
  }
  const jobs = new TestJobs();
  const mail: Ctx['mail'] = [];
  const stripe = new FakeStripe();
  const mod = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(JobsService).useValue(jobs)
    .overrideProvider(MailTransport).useValue({ send: async (m: any) => void mail.push(m) })
    .overrideProvider(StripeClient).useValue(stripe)
    .compile();
  const app = mod.createNestApplication<NestExpressApplication>({ rawBody: true, logger: process.env.SHOW_LOGS ? undefined : false });
  setupApp(app);
  // One port for the whole file: supertest would otherwise open and close a server per request.
  await app.listen(0, '127.0.0.1');
  await app.get(RedisService).client.flushdb();
  return {
    url: `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`,
    app, mail, mdi, stripe, db: app.get(PrismaService),
    jobs: {
      pending,
      async drain() { for (let n = 0; pending.length; n++) { if (n > 500) throw new Error('Jobs never settle'); const j = pending.shift()!; await jobs.run(j.name, j.data); } },
      tick: (n) => jobs.run(n, {}),
    },
    async close() { await app.close(); mdi.server.close(); },
  };
}

let ip = 0;
/** One browser: keeps cookies, sends Origin and the CSRF token, and has its own address. */
export class Browser {
  cookies = new Map<string, string>();
  address = `10.${(ip >> 16) & 255}.${(ip >> 8) & 255}.${ip++ & 255}`;
  constructor(private readonly ctx: Ctx) {}
  async send(method: 'get' | 'post' | 'patch' | 'put' | 'delete', path: string, body?: unknown, headers: Record<string, string> = {}, file?: { data: Buffer; name: string; purpose: string }) {
    let r = request(this.ctx.url)[method](`/api/v1${path}`).set('X-Forwarded-For', this.address);
    const all: Record<string, string> = { ...(method !== 'get' && { Origin: ORIGIN, ...(this.cookies.get('crx_csrf') && { 'X-CSRF-Token': this.cookies.get('crx_csrf')! }) }), ...headers };
    if (this.cookies.size) all.Cookie = [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ');
    for (const [k, v] of Object.entries(all)) if (v) r = r.set(k, v);
    const res = await (file ? r.field('purpose', file.purpose).attach('file', file.data, file.name) : body === undefined ? r : r.send(body as object));
    for (const c of ([] as string[]).concat((res.headers['set-cookie'] as never) ?? [])) {
      const [, k, v] = /^([^=]+)=([^;]*)/.exec(c)!;
      if (!v || /Expires=Thu, 01 Jan 1970/.test(c)) this.cookies.delete(k);
      else this.cookies.set(k, v);
    }
    return res;
  }
  get = (p: string, h?: Record<string, string>) => this.send('get', p, undefined, h);
  post = (p: string, b: unknown = {}, h?: Record<string, string>) => this.send('post', p, b, h);
  patch = (p: string, b: unknown) => this.send('patch', p, b);
  put = (p: string, b: unknown) => this.send('put', p, b);
  del = (p: string) => this.send('delete', p);
  upload = (purpose: string, data = PNG, name = 'license front.png') => this.send('post', '/files', undefined, {}, { data, name, purpose });
}

export const ANSWERS = [
  { questionId: 'thyroid-history', value: 'no' },
  { questionId: 'glp1-use', value: 'never' },
  { questionId: 'symptoms', value: ['fatigue'] },
  { questionId: 'prescriptions', value: 'yes', details: 'Lisinopril 10 mg daily' },
  { questionId: 'pharmacy', value: 'Neighborhood Pharmacy' },
  { questionId: 'goal-weight', value: '160' },
  { questionId: 'signature', value: 'Sample Patient' },
];
export const intakeBody = (idFileId: string, email: string, over: any = {}) => ({
  stateCode: 'FL', dateOfBirth: '1986-04-12', goal: 'weight-management', questionnaireId: 'qn_default', questionnaireVersion: 1, answers: ANSWERS, idFileId,
  ...over,
  health: { heightFt: '5', heightIn: '7', weight: '190', bpSystolic: '124', bpDiastolic: '78', medications: 'Lisinopril 10 mg daily', conditions: 'Mild hypertension', allergies: 'Penicillin', pregnant: 'no', ...over.health },
  details: { firstName: 'Sample', lastName: 'Patient', email, gender: 'female', phone: '3055550148', phoneType: 'cell', line1: '1200 Sample Oak Ave', line2: 'Apt 4B', city: 'Miami', zip: '33131', emailOptIn: true, smsOptIn: false, ...over.details },
  selection: { productSlug: 'compounded-semaglutide', months: 6, ...over.selection },
  consents: { telehealth: true, terms: true, ...over.consents },
});

export async function submitIntake(ctx: Ctx, email: string, over: any = {}, b = new Browser(ctx)) {
  const f = await b.upload('intake-id');
  const r = await b.post('/intake/submissions', intakeBody(f.body.data?.id, email, over));
  return { b, r };
}
export async function signIn(ctx: Ctx, email: string, b = new Browser(ctx)) {
  await b.post('/auth/otp/request', { email });
  await ctx.jobs.drain();
  const code = [...ctx.mail].reverse().find((m) => m.to === email && m.code)!.code!;
  const r = await b.post('/auth/otp/verify', { email, code });
  if (r.status !== 200) throw new Error(`sign-in ${r.status}`);
  return b;
}
export async function member(ctx: Ctx, email: string, over: any = {}) {
  const { r } = await submitIntake(ctx, email, over);
  if (r.status !== 201) throw new Error(JSON.stringify(r.body));
  return { b: await signIn(ctx, email), caseId: r.body.data.caseId as string, submission: r.body.data };
}
export async function admin(ctx: Ctx, email = 'staff@clinicsrx.test') {
  const { createAdmin } = await import('../src/cli/create-admin');
  const { totpAt } = await import('../src/common/crypto');
  await createAdmin(ctx.db, email, 'Staff Person', 'a-long-password-1');
  const b = new Browser(ctx);
  await b.post('/admin/auth/login', { email, password: 'a-long-password-1' });
  const { secret } = (await b.post('/admin/auth/totp/setup')).body.data;
  const r = await b.post('/admin/auth/totp/verify', { code: totpAt(secret, Math.floor(Date.now() / 30000)) });
  if (r.status !== 200) throw new Error(`admin ${r.status}`);
  return { b, secret: secret as string };
}
/** Marks the card of a plan as saved, the way Stripe tells us. */
export async function saveCard(ctx: Ctx, caseRef: string) {
  const c = await ctx.db.case.findUniqueOrThrow({ where: { number: Number(caseRef.slice(4)) }, include: { subscription: true } });
  const i = ctx.stripe.intents.get(c.subscription!.stripeSetupIntentId!);
  Object.assign(i, { status: 'succeeded', payment_method: `pm_${randomUUID()}` });
  return stripeEvent(ctx, 'setup_intent.succeeded', i);
}
export async function stripeEvent(ctx: Ctx, type: string, object: any, id = `evt_${randomUUID()}`, secret = 'whsec_test') {
  const payload = JSON.stringify({ id, type, data: { object } });
  const sig = new Stripe('sk_test_fake').webhooks.generateTestHeaderString({ payload, secret });
  const r = await request(ctx.url).post('/api/v1/webhooks/stripe').set('stripe-signature', sig).set('Content-Type', 'application/json').send(payload);
  await ctx.jobs.drain();
  return r;
}
export async function mdiEvent(ctx: Ctx, body: object, secret = 'mdi-webhook-secret') {
  const payload = JSON.stringify({ timestamp: Date.now(), ...body });
  const r = await request(ctx.url).post('/api/v1/webhooks/mdi').set('Signature', createHmac('sha256', secret).update(payload).digest('hex')).set('Content-Type', 'application/json').send(payload);
  await ctx.jobs.drain();
  return r;
}
