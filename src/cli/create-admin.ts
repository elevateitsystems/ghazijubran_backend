import '../config/env';
import { createInterface } from 'readline';
import { Writable } from 'stream';
import { PrismaClient } from '@prisma/client';
import { hashPassword } from '../common/crypto';
import { EMAIL } from '../common/validation';

/** Creates a staff account, or resets its password and authenticator. Usage: yarn admin:create name@example.com "Full Name" */
export async function createAdmin(db: PrismaClient, address: string, name: string, password: string) {
  const email = address.trim().toLowerCase();
  if (!EMAIL.test(email)) throw new Error('Enter a valid email address.');
  if (password.length < 12) throw new Error('Use a password of at least 12 characters.');
  const existing = await db.user.findUnique({ where: { email } });
  if (existing?.role === 'member') throw new Error('This email belongs to a patient. Use a different one for staff.');
  const data = { name, passwordHash: await hashPassword(password), totpSecretEnc: null, totpEnabledAt: null, totpLastStep: null };
  const user = await db.user.upsert({ where: { email }, create: { ...data, email, role: 'admin' }, update: data });
  await db.session.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date() } });
  await db.auditLog.create({ data: { action: existing ? 'admin-reset' : 'admin-created', entity: 'user', entityId: user.id } });
  return user;
}

if (require.main === module) {
  const [address, name] = process.argv.slice(2);
  const db = new PrismaClient();
  // The password is typed, not passed as an argument, so it stays out of the shell history.
  const quiet = new Writable({ write: (_c, _e, done) => done() });
  const rl = createInterface({ input: process.stdin, output: quiet, terminal: process.stdin.isTTY });
  if (!address || !name) {
    console.error('Usage: yarn admin:create name@example.com "Full Name"');
    process.exit(1);
  }
  process.stdout.write('New password (at least 12 characters, not shown): ');
  rl.question('', (password) => {
    rl.close();
    createAdmin(db, address, name, password)
      .then((u) => console.log(`\nReady: ${u.email}. The authenticator app is set up at first sign-in.`))
      .catch((e: Error) => {
        console.error(`\n${e.message}`);
        process.exitCode = 1;
      })
      .finally(() => db.$disconnect());
  });
}
