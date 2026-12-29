import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  scrypt,
  timingSafeEqual,
} from 'crypto';
import { env } from '../config/env';

const dataKey = () => Buffer.from(env().DATA_ENCRYPTION_KEY, 'base64');

/** AES-256-GCM. Format: v1.<iv>.<tag>.<ciphertext>, all base64url. */
export function encrypt(plain: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', dataKey(), iv);
  const body = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return ['v1', iv, c.getAuthTag(), body]
    .map((p) => (typeof p === 'string' ? p : p.toString('base64url')))
    .join('.');
}

export function decrypt(value: string): string {
  const [version, iv, tag, body] = value.split('.');
  if (version !== 'v1') throw new Error('Unknown encryption version');
  const d = createDecipheriv('aes-256-gcm', dataKey(), Buffer.from(iv, 'base64url'), {
    authTagLength: 16,
  });
  d.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([d.update(Buffer.from(body, 'base64url')), d.final()]).toString('utf8');
}

export const encryptJson = (v: unknown) => encrypt(JSON.stringify(v));
export const decryptJson = <T>(v: string): T => JSON.parse(decrypt(v)) as T;

export const randomToken = () => randomBytes(32).toString('base64url');
export const sha256 = (v: string | Buffer) => createHash('sha256').update(v).digest('hex');

/** Keyed hash. `scope` stops a value made for one use being accepted for another. */
export const keyedHash = (scope: string, v: string) =>
  createHmac('sha256', env().APP_SECRET).update(`${scope}\0${v}`).digest('hex');

export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

const SCRYPT = { N: 2 ** 16, r: 8, p: 1, maxmem: 128 * 1024 * 1024 };
const derive = (password: string, salt: Buffer) =>
  new Promise<Buffer>((ok, no) =>
    scrypt(password.normalize('NFKC'), salt, 32, SCRYPT, (e, k) => (e ? no(e) : ok(k))),
  );

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  return `scrypt.${salt.toString('base64url')}.${(await derive(password, salt)).toString('base64url')}`;
}

export async function verifyPassword(password: string, stored: string | null): Promise<boolean> {
  // Do the same work when there is no such account, so timing reveals nothing.
  const [, salt, key] = (stored ?? `scrypt.${'A'.repeat(22)}.${'A'.repeat(43)}`).split('.');
  const actual = await derive(password, Buffer.from(salt, 'base64url'));
  return timingSafeEqual(actual, Buffer.from(key, 'base64url')) && stored !== null;
}

// ── Authenticator app codes (RFC 6238: SHA-1, 30 seconds, 6 digits) ──
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function newTotpSecret(): string {
  let bits = '';
  for (const b of randomBytes(20)) bits += b.toString(2).padStart(8, '0');
  return bits.match(/.{5}/g)!.map((x) => B32[parseInt(x, 2)]).join('');
}

export function totpAt(secret: string, step: number): string {
  let bits = '';
  for (const ch of secret) bits += B32.indexOf(ch).toString(2).padStart(5, '0');
  const key = Buffer.from(bits.match(/.{8}/g)!.map((x) => parseInt(x, 2)));
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(step));
  const h = createHmac('sha1', key).update(msg).digest();
  const o = h[19] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

/** Returns the matching time step, or null. Allows one step of clock drift. */
export function checkTotp(secret: string, code: string, now = Date.now()): number | null {
  const step = Math.floor(now / 30_000);
  for (const s of [step, step - 1, step + 1]) if (safeEqual(totpAt(secret, s), code)) return s;
  return null;
}
