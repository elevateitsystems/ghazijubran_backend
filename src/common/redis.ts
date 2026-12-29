import { Injectable, OnModuleDestroy } from '@nestjs/common';
import Redis, { RedisOptions } from 'ioredis';
import { env } from '../config/env';
import { ApiError } from './errors';

export const redisOptions = (): RedisOptions => ({
  host: env().REDIS_HOST,
  port: env().REDIS_PORT,
  username: env().REDIS_USERNAME || undefined,
  password: env().REDIS_PASSWORD || undefined,
  db: env().REDIS_DB,
  tls: env().REDIS_TLS ? {} : undefined,
});

@Injectable()
export class RedisService implements OnModuleDestroy {
  readonly client = new Redis({ ...redisOptions(), maxRetriesPerRequest: 2 });

  constructor() {
    this.client.on('error', () => undefined); // surfaced by /health and by failing calls
  }

  onModuleDestroy() {
    this.client.disconnect();
  }

  /** Counts one hit and throws 429 when over the limit. Fails closed if Redis is down. */
  async limit(
    key: string,
    max: number,
    windowSeconds: number,
    code = 'RATE_LIMITED',
    message = 'Too many requests. Please wait and try again.',
  ) {
    const count = (await this.client.eval(
      "local c=redis.call('INCR',KEYS[1]) if c==1 then redis.call('EXPIRE',KEYS[1],ARGV[1]) end return c",
      1,
      `rl:${key}`,
      windowSeconds,
    )) as number;
    if (count > max) throw new ApiError(429, code, message);
  }
}
