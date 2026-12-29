import { checkTotp, decrypt, encrypt, hashPassword, newTotpSecret, totpAt, verifyPassword } from './crypto';

describe('crypto', () => {
  it('encrypts, decrypts and detects tampering', () => {
    const a = encrypt('Penicillin — é');
    expect(a).not.toContain('Penicillin');
    expect(encrypt('Penicillin — é')).not.toBe(a);
    expect(decrypt(a)).toBe('Penicillin — é');
    const p = a.split('.');
    p[3] = (p[3][0] === 'A' ? 'B' : 'A') + p[3].slice(1);
    expect(() => decrypt(p.join('.'))).toThrow();
  });
  it('matches the RFC 6238 test values', () => {
    const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
    const at = (t: number) => totpAt(secret, Math.floor(t / 30));
    expect([59, 1111111109, 1234567890, 2000000000].map(at)).toEqual(['287082', '081804', '005924', '279037']);
    expect(checkTotp(secret, '287082', 59_000)).toBe(1);
    expect(checkTotp(secret, '287082', 200_000)).toBeNull();
    expect(newTotpSecret()).toMatch(/^[A-Z2-7]{32}$/);
  });
  it('checks passwords, and refuses when there is no account', async () => {
    const h = await hashPassword('correct horse battery');
    expect(await verifyPassword('correct horse battery', h)).toBe(true);
    expect(await verifyPassword('wrong', h)).toBe(false);
    expect(await verifyPassword('anything', null)).toBe(false);
  });
});
