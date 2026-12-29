import { parseEnv } from './env';

const good = {
  APP_ENV: 'production', DATABASE_URL: 'postgresql://x', DATA_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString('base64'), APP_SECRET: 'x'.repeat(32), WEB_ORIGINS: 'https://clinicsrx.com',
  MAIL_HOST: 'smtp', MAIL_FROM_ADDRESS: 'a@b.co', CLAMAV_HOST: 'clamav', STORAGE_DRIVER: 's3', PRIVATE_S3_BUCKET: 'b', AWS_ACCESS_KEY_ID: 'k', AWS_SECRET_ACCESS_KEY: 's',
};
describe('settings', () => {
  it('accepts a complete production setup', () => expect(parseEnv(good).APP_ENV).toBe('production'));
  it.each([
    ['no APP_ENV', { APP_ENV: undefined }], ['a short encryption key', { DATA_ENCRYPTION_KEY: 'abc' }], ['a short secret', { APP_SECRET: 'short' }], ['no virus scanner', { CLAMAV_HOST: '' }], ['local file storage', { STORAGE_DRIVER: 'local' }],
    ['plain http', { WEB_ORIGINS: 'http://clinicsrx.com' }], ['Stripe without a webhook secret', { STRIPE_ENABLED: 'true', STRIPE_SECRET_KEY: 'x' }], ['MDI without credentials', { MDI_ENABLED: 'true' }],
  ])('refuses to start with %s', (_n, over) => expect(() => parseEnv({ ...good, ...over })).toThrow('Invalid configuration'));
});
