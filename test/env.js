// Test settings. Set before the app reads .env, so nothing real is ever used.
const base = process.env.TEST_DATABASE_URL || 'postgresql://postgres:test@127.0.0.1:55432/clinicsrx_test';
const u = new URL(base);
if (!u.pathname.includes('test')) throw new Error('TEST_DATABASE_URL must name a test database');
Object.assign(process.env, {
  APP_ENV: 'test', TEST_BASE_URL: base, DATABASE_URL: base, WEB_ORIGINS: 'https://site.test', TRUST_PROXY_HOPS: '1',
  REDIS_HOST: process.env.TEST_REDIS_HOST || '127.0.0.1', REDIS_PORT: process.env.TEST_REDIS_PORT || '56379', REDIS_USERNAME: '', REDIS_PASSWORD: '', REDIS_TLS: 'false',
  DATA_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'), APP_SECRET: 'test-secret-test-secret-test-secret-1234',
  MAIL_HOST: '', STORAGE_DRIVER: 'local', LOCAL_STORAGE_DIR: require('path').join(require('os').tmpdir(), 'clinicsrx-test-files'), CLAMAV_HOST: '', API_PUBLIC_URL: '',
  STRIPE_ENABLED: 'true', STRIPE_SECRET_KEY: 'sk_test_fake', STRIPE_WEBHOOK_SECRET: 'whsec_test',
  MDI_ENABLED: 'true', MDI_CLIENT_ID: 'id', MDI_CLIENT_SECRET: 'secret', MDI_WEBHOOK_SECRET: 'mdi-webhook-secret',
});
