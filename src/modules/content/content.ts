import { Controller, Get, Header, Module, Param, Query } from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { BlogPost } from '@prisma/client';
import { z } from 'zod';
import { Access } from '../../common/access';
import { notFound } from '../../common/errors';
import { zod } from '../../common/validation';
import { PrismaService } from '../../prisma/prisma.service';

const CACHE = 'public, max-age=60, stale-while-revalidate=300';
const faqQuery = z.object({ ids: z.string().max(2000).optional() });

@ApiTags('Content')
@Access('public')
@Controller()
export class ContentController {
  constructor(private readonly prisma: PrismaService) {}

  @ApiOperation({ summary: 'CNT-01 FAQs' })
  @ApiQuery({ name: 'ids', required: false, description: 'Comma-separated; order is kept' })
  @Header('Cache-Control', CACHE)
  @Get('faqs')
  async faqs(@Query(zod(faqQuery)) q: z.infer<typeof faqQuery>) {
    const ids = q.ids?.split(',').map((s) => s.trim());
    const rows = await this.prisma.faq.findMany({
      where: ids && { id: { in: ids } },
      orderBy: { sortOrder: 'asc' },
      select: { id: true, question: true, answer: true },
    });
    return ids ? rows.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id)) : rows;
  }

  private post({ body: _, publishedAt, ...p }: BlogPost) {
    return { ...p, publishedAt: publishedAt.toISOString().slice(0, 10) };
  }
  @ApiOperation({ summary: 'CNT-02 Blog posts' })
  @Header('Cache-Control', CACHE)
  @Get('posts')
  async posts() {
    return (await this.prisma.blogPost.findMany({ orderBy: { publishedAt: 'desc' } })).map((p) => this.post(p));
  }
  @ApiOperation({ summary: 'CNT-03 One blog post' })
  @Header('Cache-Control', CACHE)
  @Get('posts/:slug')
  async onePost(@Param('slug') slug: string) {
    const p = await this.prisma.blogPost.findUnique({ where: { slug } });
    if (!p) throw notFound();
    return { ...this.post(p), body: p.body };
  }
  @ApiOperation({ summary: 'CNT-04 Legal page. `body` appears once the approved text is added' })
  @Header('Cache-Control', CACHE)
  @Get('legal/:slug')
  async legal(@Param('slug') slug: string) {
    const p = await this.prisma.legalPage.findUnique({ where: { slug } });
    if (!p) throw notFound();
    return { slug: p.slug, title: p.title, summary: p.summary, ...(p.body && { body: p.body, version: p.version }) };
  }
}

@Module({ controllers: [ContentController] })
export class ContentModule {}
