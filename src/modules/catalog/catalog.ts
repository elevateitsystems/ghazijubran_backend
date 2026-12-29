import { Controller, Get, Header, Injectable, Module, Param, Query } from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { PlanPrice, Prisma, PricingKind, Product } from '@prisma/client';
import { z } from 'zod';
import { Access } from '../../common/access';
import { notFound } from '../../common/errors';
import { zod } from '../../common/validation';
import { PrismaService } from '../../prisma/prisma.service';

/** Plan lengths on sale. Must match ENABLED_PLAN_DURATIONS in the frontend. */
export const SOLD_MONTHS = [6, 3, 2, 1];
const CACHE = 'public, max-age=60, stale-while-revalidate=300';
const list = z.string().max(4000).optional().transform((v) => v?.split(',').map((s) => s.trim()).filter(Boolean));
const productQuery = z.object({ category: z.string().max(100).optional(), slugs: list });

const categoryInclude = {
  groups: { orderBy: { sortOrder: 'asc' }, include: { items: { orderBy: { sortOrder: 'asc' } } } },
} satisfies Prisma.CategoryInclude;

@Injectable()
export class CatalogService {
  constructor(private readonly prisma: PrismaService) {}

  private category(c: Prisma.CategoryGetPayload<{ include: typeof categoryInclude }>) {
    const { sortOrder: _, groups, ...rest } = c;
    return {
      ...rest,
      groups: groups.map((g) => ({ id: g.id, title: g.title, subtitle: g.subtitle, productSlugs: g.items.map((i) => i.productSlug) })),
    };
  }
  private product(p: Product & { prices: PlanPrice[] }) {
    const pricing =
      p.pricingKind === PricingKind.priced
        ? {
            kind: 'priced',
            plans: [...p.prices].sort((a, b) => b.months - a.months).map((x) => ({ months: x.months, monthlyPrice: x.monthlyPriceCents / 100 })),
          }
        : p.pricingKind === PricingKind.unavailable
          ? { kind: 'unavailable', reason: p.unavailableReason ?? "This treatment isn't offered online right now." }
          : { kind: 'after-review' };
    return {
      slug: p.slug,
      name: p.name,
      categorySlug: p.categorySlug,
      form: p.form,
      ...(p.groupLabel && { groupLabel: p.groupLabel }),
      ...(p.tagline && { tagline: p.tagline }),
      description: p.description,
      image: p.image,
      pricing,
      whatYouGet: p.whatYouGet,
      howToTake: p.howToTake,
      sideEffects: { intro: p.sideEffectsIntro, items: p.sideEffectsItems },
    };
  }

  async categories() {
    return (await this.prisma.category.findMany({ orderBy: { sortOrder: 'asc' }, include: categoryInclude })).map((c) => this.category(c));
  }
  async categoryBySlug(slug: string) {
    const c = await this.prisma.category.findUnique({ where: { slug }, include: categoryInclude });
    if (!c) throw notFound();
    return this.category(c);
  }
  async products(q: { category?: string; slugs?: string[] }) {
    const rows = await this.prisma.product.findMany({
      where: { categorySlug: q.category, ...(q.slugs && { slug: { in: q.slugs } }) },
      include: { prices: true },
      orderBy: { sortOrder: 'asc' },
    });
    if (q.slugs) rows.sort((a, b) => q.slugs!.indexOf(a.slug) - q.slugs!.indexOf(b.slug));
    return rows.map((p) => this.product(p));
  }
  async productBySlug(slug: string) {
    const p = await this.prisma.product.findUnique({ where: { slug }, include: { prices: true } });
    if (!p) throw notFound();
    return this.product(p);
  }
  states() {
    return this.prisma.state.findMany({ orderBy: { name: 'asc' } });
  }
}

@ApiTags('Catalog')
@Access('public')
@Controller()
export class CatalogController {
  constructor(private readonly catalog: CatalogService) {}

  @ApiOperation({ summary: 'CAT-01 List categories' })
  @Header('Cache-Control', CACHE)
  @Get('categories')
  categories() {
    return this.catalog.categories();
  }
  @ApiOperation({ summary: 'CAT-02 One category' })
  @Header('Cache-Control', CACHE)
  @Get('categories/:slug')
  category(@Param('slug') slug: string) {
    return this.catalog.categoryBySlug(slug);
  }
  @ApiOperation({ summary: 'CAT-03 List products' })
  @ApiQuery({ name: 'category', required: false })
  @ApiQuery({ name: 'slugs', required: false, description: 'Comma-separated; order is kept' })
  @Header('Cache-Control', CACHE)
  @Get('products')
  products(@Query(zod(productQuery)) q: z.infer<typeof productQuery>) {
    return this.catalog.products(q);
  }
  @ApiOperation({ summary: 'CAT-04 One product' })
  @Header('Cache-Control', CACHE)
  @Get('products/:slug')
  product(@Param('slug') slug: string) {
    return this.catalog.productBySlug(slug);
  }
  @ApiOperation({ summary: 'CAT-05 State availability' })
  @Header('Cache-Control', CACHE)
  @Get('states')
  states() {
    return this.catalog.states();
  }
}

@Module({ controllers: [CatalogController], providers: [CatalogService] })
export class CatalogModule {}
