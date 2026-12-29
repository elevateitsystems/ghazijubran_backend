import 'dotenv/config';
import { z } from 'zod';

const bool = (fallback: boolean) =>
  z
    .enum(['true', 'false', ''])
    .optional()
    .transform((v) => (v ? v === 'true' : fallback));
const text = z.string().trim().optional().default('');
const int = (fallback: number) => z.coerce.number().int().default(fallback);

const schema = z.object({
  // No default: a server that forgets it must not run with development settings.
  APP_ENV: z.enum(['development', 'test', 'staging', 'production'], { error: (i) => (i.input ? 'must be development, test, staging or production' : 'is missing') }),
  PORT: int(4000),
  // Public addresses. The API normally sits behind the website's /api/v1 rewrite.
  WEB_ORIGINS: z.string().default('http://localhost:3000'),
  API_PUBLIC_URL: text,
  TRUST_PROXY_HOPS: int(0),

  DATABASE_URL: z.string().min(1),
  REDIS_HOST: z.string().default('127.0.0.1'),
  REDIS_PORT: int(6379),
  REDIS_USERNAME: text,
  REDIS_PASSWORD: text,
  REDIS_TLS: bool(false),
  REDIS_DB: int(0),
  RUN_WORKER: bool(true),

  // 32 random bytes each, base64. Generate with: openssl rand -base64 32
  DATA_ENCRYPTION_KEY: z
    .string('is missing')
    .refine((v) => Buffer.from(v, 'base64').length === 32, {
      message: 'must be 32 bytes in base64 (openssl rand -base64 32)',
    }),
  APP_SECRET: z
    .string('is missing')
    .min(32, 'must be at least 32 characters (openssl rand -base64 32)'),
  MEMBER_SESSION_DAYS: int(30),
  ADMIN_SESSION_HOURS: int(8),

  MAIL_HOST: text,
  MAIL_PORT: int(587),
  MAIL_USERNAME: text,
  MAIL_PASSWORD: text,
  MAIL_FROM_ADDRESS: text,
  MAIL_FROM_NAME: z.string().default('ClinicsRx'),

  STORAGE_DRIVER: z.enum(['local', 's3']).default('local'),
  LOCAL_STORAGE_DIR: z.string().default('.private-storage'),
  PRIVATE_S3_BUCKET: text,
  AWS_REGION: z.string().default('us-east-1'),
  AWS_S3_ENDPOINT: text,
  AWS_S3_FORCE_PATH_STYLE: bool(false),
  AWS_ACCESS_KEY_ID: text,
  AWS_SECRET_ACCESS_KEY: text,
  S3_SERVER_SIDE_ENCRYPTION: z.enum(['', 'AES256', 'aws:kms']).default(''),
  CLAMAV_HOST: text,
  CLAMAV_PORT: int(3310),

  STRIPE_ENABLED: bool(false),
  STRIPE_SECRET_KEY: text,
  STRIPE_WEBHOOK_SECRET: text,

  MDI_ENABLED: bool(false),
  MDI_BASE_URL: z.string().default('https://api.mdintegrations.com/v1'),
  MDI_CLIENT_ID: text,
  MDI_CLIENT_SECRET: text,
  MDI_WEBHOOK_SECRET: text,
  // The MDI docs only call this header "Signature"; confirm it in the sandbox.
  MDI_WEBHOOK_SIGNATURE_HEADER: z.string().default('signature'),

  BOOKING_TIME_ZONE: z.string().default('America/New_York'),
  BOOKING_START_HOUR: int(9),
  BOOKING_END_HOUR: int(17),
});

export type Env = z.infer<typeof schema>;

export function parseEnv(source: NodeJS.ProcessEnv): Env {
  const parsed = schema.safeParse(source);
  const problems: string[] = [];
  if (!parsed.success) {
    for (const i of parsed.error.issues)
      problems.push(`${i.path.join('.')} ${i.message}`);
    throw new Error(`Invalid configuration:\n- ${problems.join('\n- ')}`);
  }
  const env = parsed.data;
  const need = (when: boolean, why: string, ...keys: (keyof Env)[]) => {
    if (!when) return;
    for (const k of keys) if (!env[k]) problems.push(`${k} is required ${why}`);
  };
  const live = env.APP_ENV === 'production' || env.APP_ENV === 'staging';
  need(env.STRIPE_ENABLED, 'when STRIPE_ENABLED=true', 'STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET');
  need(env.MDI_ENABLED, 'when MDI_ENABLED=true', 'MDI_CLIENT_ID', 'MDI_CLIENT_SECRET', 'MDI_WEBHOOK_SECRET');
  need(env.STORAGE_DRIVER === 's3', 'when STORAGE_DRIVER=s3', 'PRIVATE_S3_BUCKET', 'AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY');
  need(live, 'outside development', 'MAIL_HOST', 'MAIL_FROM_ADDRESS', 'CLAMAV_HOST');
  if (live && env.STORAGE_DRIVER !== 's3')
    problems.push('STORAGE_DRIVER must be s3 outside development');
  if (live && env.WEB_ORIGINS.split(',').some((o) => !o.trim().startsWith('https://')))
    problems.push('WEB_ORIGINS must use https outside development');
  if (problems.length)
    throw new Error(`Invalid configuration:\n- ${problems.join('\n- ')}`);
  return env;
}

let cached: Env | undefined;
export const env = (): Env => (cached ??= parseEnv(process.env));
export const isLive = () =>
  env().APP_ENV === 'production' || env().APP_ENV === 'staging';
export const webOrigins = () =>
  env()
    .WEB_ORIGINS.split(',')
    .map((o) => o.trim().replace(/\/$/, ''))
    .filter(Boolean);
