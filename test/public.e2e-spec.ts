import { addDays, dateIn } from '../src/common/time';
import { Browser, Ctx, start } from './harness';

let ctx: Ctx;
beforeAll(async () => { ctx = await start('public', 2); });
afterAll(() => ctx.close());

describe('catalog and content', () => {
  it.each([['/categories', 5], ['/products', 29], ['/states', 51], ['/faqs', 1], ['/posts', 1]])('%s is loaded', async (path, min) => {
    const r = await new Browser(ctx).get(path);
    expect(r.status).toBe(200);
    expect(JSON.stringify(r.body.data).length).toBeGreaterThan(50);
    const rows = Array.isArray(r.body.data) ? r.body.data : Object.values(r.body.data).flat();
    expect(rows.length).toBeGreaterThanOrEqual(min as number);
  });
  it('opens single items and hides internal fields', async () => {
    const b = new Browser(ctx);
    const p = await b.get('/products/compounded-semaglutide');
    expect(p.status).toBe(200);
    expect(JSON.stringify(p.body)).not.toMatch(/mdiOfferingId|monthlyPriceCents/);
    for (const path of ['/categories/weight-management', '/legal/privacy-policy', '/legal/terms-of-service', '/legal/telehealth-consent']) expect((await b.get(path)).status).toBe(200);
    for (const path of ['/categories/x', '/products/x', '/posts/x', '/legal/x']) expect((await b.get(path)).status).toBe(404);
    const post = await ctx.db.blogPost.findFirstOrThrow();
    expect((await b.get(`/posts/${post.slug}`)).status).toBe(200);
  });
});

describe('contact form', () => {
  const body = { name: 'Sample Visitor', email: 'v@visitors.test', topic: 'general', message: 'A question about shipping.', privacyConfirmed: true };
  it('saves and forwards a message, and quietly drops bots', async () => {
    const b = new Browser(ctx);
    expect((await b.post('/contact-messages', body)).body.data.received).toBe(true);
    await ctx.jobs.drain();
    expect(ctx.mail.at(-1)).toMatchObject({ replyTo: 'v@visitors.test' });
    expect((await b.post('/contact-messages', { ...body, website: 'spam' })).body.data.received).toBe(true);
    expect(await ctx.db.contactMessage.count()).toBe(1);
    const bad = await b.post('/contact-messages', { ...body, message: 'short', privacyConfirmed: false, email: 'v@visitors.test\r\nBcc: x@y.z' });
    expect(Object.keys(bad.body.error.fields).sort()).toEqual(['email', 'message', 'privacyConfirmed']);
  });
});

describe('booking', () => {
  const zone = 'America/New_York';
  const make = (slotStart: string, over = {}) => ({ topicId: 'pricing', slotStart, timeZone: zone, contactMethod: 'phone', firstName: 'Sample', lastName: 'Visitor', email: 'v@visitors.test', phone: '305-555-0148', state: 'FL', notes: 'Afternoon is best', consent: true, ...over });
  const free = async () => {
    for (let i = 1; i < 6; i++) {
      const r = await new Browser(ctx).get(`/booking/availability?date=${addDays(dateIn(new Date(), zone), i)}&timeZone=${zone}`);
      const s = r.body.data.filter((x: any) => x.available);
      if (s.length) return s.map((x: any) => x.start as string) as string[];
    }
    throw new Error('No slots');
  };
  it('lets only one person have a slot', async () => {
    const [slot] = await free();
    const all = await Promise.all(Array.from({ length: 5 }, () => new Browser(ctx).post('/bookings', make(slot))));
    expect(all.map((r) => r.status).sort()).toEqual([201, 409, 409, 409, 409]);
    expect(await free()).not.toContain(slot);
    await ctx.jobs.drain();
    const mails = ctx.mail.filter((m) => m.ics);
    expect(mails).toHaveLength(2);
    expect(JSON.stringify(mails)).not.toContain('Afternoon is best');
  });
  it('refuses invented times and missing details', async () => {
    const [, slot] = await free();
    const b = new Browser(ctx);
    expect((await b.post('/bookings', make(new Date(Date.parse(slot) + 60_000).toISOString()))).body.error.fields).toHaveProperty('slotStart');
    expect((await b.post('/bookings', make('2020-01-06T15:00:00.000Z'))).status).toBe(422);
    expect((await b.post('/bookings', make(slot, { phone: '123' }))).body.error.fields).toHaveProperty('phone');
    expect((await b.get('/booking/availability?date=2020-01-01&timeZone=America/New_York')).status).toBe(422);
    expect((await b.get(`/booking/availability?date=${addDays(dateIn(new Date(), zone), 2)}&timeZone=Mars/Base`)).status).toBe(422);
    const topics = await b.get('/booking/topics');
    expect(topics.body.data).toHaveLength(4);
  });
  it('limits bookings per visitor', async () => {
    const b = new Browser(ctx);
    let last = 0;
    for (let i = 0; i < 6; i++) last = (await b.post('/bookings', {})).status;
    expect(last).toBe(429);
  });
});
