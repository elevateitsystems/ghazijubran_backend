import { Global, Injectable, Logger, Module, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { Queue, Worker } from 'bullmq';
import { redisOptions } from '../common/redis';
import { env } from '../config/env';

export type JobData = Record<string, unknown>;
type Handler = (data: any) => Promise<unknown>;

/**
 * Background work. Handlers must be safe to run more than once. Job data holds
 * IDs only, never health data or codes, because Redis is not encrypted by us.
 */
export abstract class JobsService {
  protected readonly log = new Logger('Jobs');
  protected readonly handlers = new Map<string, Handler>();
  protected readonly schedules: { name: string; everyMs: number }[] = [];

  handle<T extends JobData>(name: string, handler: (data: T) => Promise<unknown>) {
    this.handlers.set(name, handler);
  }
  every(name: string, everyMs: number, handler: () => Promise<unknown>) {
    this.handlers.set(name, handler);
    this.schedules.push({ name, everyMs });
  }
  abstract add(name: string, data?: JobData): Promise<void>;

  /** For use after a database commit: the scheduled sweeps pick up anything lost here. */
  async tryAdd(name: string, data: JobData = {}) {
    try {
      await this.add(name, data);
    } catch {
      this.log.error(`Could not queue ${name}`);
    }
  }
  async run(name: string, data: JobData) {
    const h = this.handlers.get(name);
    if (!h) throw new Error(`No handler for ${name}`);
    await h(data);
  }
}

@Injectable()
export class QueueJobsService extends JobsService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly queue = new Queue('clinicsrx', { connection: { ...redisOptions(), maxRetriesPerRequest: 2 } });
  private worker?: Worker;

  constructor() {
    super();
    this.queue.on('error', () => undefined);
  }

  async add(name: string, data: JobData = {}) {
    await this.queue.add(name, data, {
      attempts: 6,
      backoff: { type: 'exponential', delay: 15_000 },
      removeOnComplete: true,
      removeOnFail: { age: 7 * 86_400 },
    });
  }

  async onApplicationBootstrap() {
    if (!env().RUN_WORKER) return;
    this.worker = new Worker('clinicsrx', (job) => this.run(job.name, job.data as JobData), {
      connection: { ...redisOptions(), maxRetriesPerRequest: null },
      concurrency: 5,
    });
    this.worker.on('error', () => undefined);
    this.worker.on('failed', (job, err) =>
      this.log.error(`${job?.name} attempt ${job?.attemptsMade} failed: ${err.name}`),
    );
    for (const s of this.schedules)
      await this.queue.upsertJobScheduler(s.name, { every: s.everyMs }, { name: s.name, opts: { removeOnComplete: true, removeOnFail: 20 } });
  }

  async onModuleDestroy() {
    await this.worker?.close();
    await this.queue.close();
  }
}

@Global()
@Module({ providers: [{ provide: JobsService, useClass: QueueJobsService }], exports: [JobsService] })
export class JobsModule {}
