require('./env');
const { execFileSync } = require('child_process');
const { PrismaClient } = require('@prisma/client');

// One migrated and seeded template; each test file copies it.
module.exports = async () => {
  const url = new URL(process.env.TEST_BASE_URL);
  url.pathname = '/postgres';
  const admin = new PrismaClient({ datasourceUrl: url.href });
  await admin.$executeRawUnsafe('DROP DATABASE IF EXISTS crx_test_template WITH (FORCE)');
  await admin.$executeRawUnsafe('CREATE DATABASE crx_test_template');
  await admin.$disconnect();
  url.pathname = '/crx_test_template';
  const env = { ...process.env, DATABASE_URL: url.href };
  execFileSync('npx', ['prisma', 'migrate', 'deploy'], { env, stdio: 'pipe' });
  execFileSync('npx', ['ts-node', '-T', 'src/cli/seed.ts'], { env, stdio: 'pipe' });
};
