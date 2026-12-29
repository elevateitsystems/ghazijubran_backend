import '../config/env';
import { readFileSync } from 'fs';
import { join } from 'path';
import { Prisma, PrismaClient, PricingKind } from '@prisma/client';

const load = (n: string): any[] => JSON.parse(readFileSync(join(__dirname, '../../prisma/seed-data', `${n}.json`), 'utf8'));
const TAGS: Record<string, string> = { 'weight-management': 'GLP-1', 'anti-aging': 'Anti-aging', 'sexual-health': 'Sexual health', peptides: 'Peptides', 'hormone-therapy': 'Hormones' };

/**
 * Loads the catalog and content shown on the website. Safe to run again: it only
 * adds what is missing, so prices or text changed later are kept.
 * Prices are the website's demo prices and need approval (Q6).
 */
export async function seed(db: PrismaClient) {
  const added: Record<string, number> = {};
  const add = async (name: string, run: () => Promise<{ count: number }>) => void (added[name] = (added[name] ?? 0) + (await run()).count);
  const skipDuplicates = true;
  const categories = load('categories');
  const products = load('products');

  await add('states', () => db.state.createMany({ data: load('states'), skipDuplicates }));
  await add('categories', () => db.category.createMany({ data: categories.map(({ groups: _, ...c }, i) => ({ ...c, sortOrder: i })), skipDuplicates }));
  await db.$transaction(async (tx) => {
    const have = new Set((await tx.product.findMany({ select: { slug: true } })).map((p) => p.slug));
    for (const [i, p] of products.entries()) {
      if (have.has(p.slug)) continue;
      const { pricing, ...rest } = p;
      await tx.product.create({
        data: {
          ...rest, sortOrder: i, tag: TAGS[p.categorySlug],
          pricingKind: pricing.kind.replace('-', '_') as PricingKind, unavailableReason: pricing.reason,
          prices: { create: (pricing.plans ?? []).map((x: { months: number; monthlyPrice: number }) => ({ months: x.months, monthlyPriceCents: Math.round(x.monthlyPrice * 100) })) },
        },
      });
      added.products = (added.products ?? 0) + 1;
    }
  }, { timeout: 60_000 });
  const groups = categories.flatMap((c) => c.groups.map((g: object, i: number) => ({ ...g, categorySlug: c.slug, sortOrder: i })));
  await add('groups', () => db.productGroup.createMany({ data: groups.map(({ productSlugs: _, ...g }) => g), skipDuplicates }));
  await add('group items', () => db.productGroupItem.createMany({ data: groups.flatMap((g) => g.productSlugs.map((productSlug: string, i: number) => ({ groupId: g.id, productSlug, sortOrder: i }))), skipDuplicates }));
  // Sample questions from the website. Clinical staff must approve them (Q14).
  await add('questionnaires', () => db.questionnaire.createMany({ data: [{ key: 'qn_default', version: 1, questions: load('questions') as Prisma.InputJsonValue }], skipDuplicates }));
  await add('faqs', () => db.faq.createMany({ data: load('faqs').map((f, i) => ({ ...f, sortOrder: i })), skipDuplicates }));
  await add('posts', () => db.blogPost.createMany({ data: load('posts').map((p) => ({ ...p, publishedAt: new Date(p.publishedAt) })), skipDuplicates }));
  await add('legal pages', () => db.legalPage.createMany({ data: load('legal'), skipDuplicates }));
  await add('settings', () => db.appSettings.createMany({ data: [{ id: 1 }], skipDuplicates }));
  return added;
}

if (require.main === module) {
  const db = new PrismaClient();
  seed(db)
    .then((a) => console.log('Added:', a))
    .catch((e) => {
      console.error(e);
      process.exitCode = 1;
    })
    .finally(() => db.$disconnect());
}
