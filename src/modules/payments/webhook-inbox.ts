import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { decrypt, encrypt } from '../../common/crypto';
import { JobsService } from '../../jobs/jobs';
import { isUniqueError, PrismaService } from '../../prisma/prisma.service';

type Handler = (payload: string) => Promise<boolean>;

/** Stores each verified webhook once, answers at once, and processes it in the background. */
@Injectable()
export class WebhookInbox implements OnModuleInit {
  private readonly log = new Logger('Webhooks');
  private readonly handlers = new Map<string, Handler>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly jobs: JobsService,
  ) {}

  onModuleInit() {
    this.jobs.handle<{ id: string }>('webhook.process', ({ id }) => this.process(id));
    this.jobs.every('webhook.retry', 300_000, () => this.retry());
  }
  register(provider: 'mdi' | 'stripe', handler: Handler) {
    this.handlers.set(provider, handler);
  }

  async receive(provider: 'mdi' | 'stripe', externalId: string, type: string, payload: string) {
    try {
      const row = await this.prisma.webhookEvent.create({ data: { provider, externalId, type: type.slice(0, 100), payloadEnc: encrypt(payload) } });
      await this.jobs.tryAdd('webhook.process', { id: row.id });
    } catch (e) {
      if (!isUniqueError(e)) throw e; // a repeat delivery is fine
    }
    return { received: true };
  }

  async process(id: string) {
    const row = await this.prisma.webhookEvent.findUnique({ where: { id } });
    if (!row || row.status === 'processed' || row.status === 'ignored') return;
    try {
      const handled = await this.handlers.get(row.provider)!(decrypt(row.payloadEnc));
      await this.prisma.webhookEvent.update({ where: { id }, data: { status: handled ? 'processed' : 'ignored', processedAt: new Date(), attempts: { increment: 1 }, error: null } });
    } catch (e) {
      this.log.error(`${row.provider} ${row.type} failed: ${(e as Error).name}`);
      await this.prisma.webhookEvent.update({ where: { id }, data: { status: 'failed', attempts: { increment: 1 }, error: (e as Error).name } });
    }
  }

  async retry() {
    const rows = await this.prisma.webhookEvent.findMany({
      where: { status: { in: ['received', 'failed'] }, attempts: { lt: 20 }, receivedAt: { lt: new Date(Date.now() - 60_000) } },
      orderBy: { receivedAt: 'asc' },
      take: 200,
      select: { id: true },
    });
    for (const r of rows) await this.process(r.id);
  }
}
