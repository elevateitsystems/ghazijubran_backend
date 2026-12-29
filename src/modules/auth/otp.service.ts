import { Injectable, OnModuleInit } from '@nestjs/common';
import { OtpPurpose } from '@prisma/client';
import { randomInt, randomUUID } from 'crypto';
import { keyedHash, safeEqual } from '../../common/crypto';
import { ApiError } from '../../common/errors';
import { RedisService } from '../../common/redis';
import { JobsService } from '../../jobs/jobs';
import { MailService } from '../../mail/mail';
import { PrismaService } from '../../prisma/prisma.service';

export const CODE_MINUTES = 10;
const MAX_ATTEMPTS = 5;

@Injectable()
export class OtpService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly jobs: JobsService,
    private readonly mail: MailService,
  ) {}

  onModuleInit() {
    this.jobs.handle<{ email: string }>('auth.sign-in-code', ({ email }) => this.sendSignInCode(email));
    this.jobs.handle<{ userId: string }>('auth.email-change-code', ({ userId }) => this.sendEmailChangeCode(userId));
  }

  private hash(id: string, code: string) {
    return keyedHash('otp', `${id}:${code}`);
  }

  private async issue(email: string, purpose: OtpPurpose, userId: string) {
    const id = randomUUID();
    const code = String(randomInt(1_000_000)).padStart(6, '0');
    const now = new Date();
    await this.prisma.$transaction([
      // Only the newest code works.
      this.prisma.otpCode.updateMany({
        where: { purpose, consumedAt: null, ...(purpose === 'sign_in' ? { email } : { userId }) },
        data: { consumedAt: now },
      }),
      this.prisma.otpCode.create({
        data: { id, email, purpose, userId, codeHash: this.hash(id, code), expiresAt: new Date(now.getTime() + CODE_MINUTES * 60_000) },
      }),
    ]);
    return code;
  }

  /** Runs in the background, so the response is the same whether or not the account exists. */
  private async sendSignInCode(email: string) {
    const user = await this.prisma.user.findUnique({ where: { email } });
    if (user?.role !== 'member') return; // staff must use a password and second factor
    const code = await this.issue(email, 'sign_in', user.id);
    await this.mail.sendNow({
      to: email,
      subject: 'Your ClinicsRx sign-in code',
      lines: [`Use this code to sign in. It expires in ${CODE_MINUTES} minutes.`, 'If you did not ask for it, you can ignore this email. Never share this code.'],
      code,
    });
  }

  private async sendEmailChangeCode(userId: string) {
    const p = await this.prisma.patientProfile.findUnique({ where: { userId } });
    if (!p?.pendingEmail) return;
    const code = await this.issue(p.pendingEmail, 'email_change', userId);
    await this.mail.sendNow({
      to: p.pendingEmail,
      subject: 'Confirm your new ClinicsRx email address',
      lines: [`Enter this code in your account to confirm the change. It expires in ${CODE_MINUTES} minutes.`],
      code,
    });
  }

  /** Uses up a code or throws. Counters depend only on the email, so they reveal nothing. */
  async consume(email: string, code: string, purpose: OtpPurpose, userId?: string): Promise<string> {
    await this.redis.limit(`otp-verify:${purpose}:${email}`, 10, 600, 'TOO_MANY_ATTEMPTS', 'Too many attempts. Please wait 10 minutes and request a new code.');
    const wrong = new ApiError(401, 'INVALID_CODE', 'That code is not correct.');
    const row = await this.prisma.otpCode.findFirst({
      where: { email, purpose, consumedAt: null, ...(userId && { userId }) },
      orderBy: { createdAt: 'desc' },
    });
    if (!row) throw wrong;
    // Count the attempt before checking it, so parallel guesses cannot exceed the limit.
    const counted = await this.prisma.otpCode.updateMany({
      where: { id: row.id, consumedAt: null, attempts: { lt: MAX_ATTEMPTS } },
      data: { attempts: { increment: 1 } },
    });
    if (!counted.count || !safeEqual(row.codeHash, this.hash(row.id, code))) throw wrong;
    if (row.expiresAt <= new Date()) throw new ApiError(401, 'CODE_EXPIRED', 'That code has expired. Request a new one.');
    const used = await this.prisma.otpCode.updateMany({ where: { id: row.id, consumedAt: null }, data: { consumedAt: new Date() } });
    if (!used.count) throw wrong;
    return row.userId!;
  }
}
