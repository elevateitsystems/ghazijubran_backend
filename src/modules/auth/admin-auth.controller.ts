import { Body, Controller, HttpCode, Post, Req, Res } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Request, Response } from 'express';
import { z } from 'zod';
import { Access, Auth, RateLimit } from '../../common/access';
import { AuditService } from '../../common/audit';
import { checkTotp, decrypt, encrypt, newTotpSecret, verifyPassword } from '../../common/crypto';
import { ApiError, conflict } from '../../common/errors';
import { RedisService } from '../../common/redis';
import { AuthContext, SessionService } from '../../common/session';
import { BodyDoc, digits, email, zod } from '../../common/validation';
import { PrismaService } from '../../prisma/prisma.service';

const loginSchema = z.object({ email, password: z.string().min(1, 'Enter your password.').max(200) });
const codeSchema = z.object({ code: digits(6, 'Enter the 6-digit code.') });

/** Staff sign-in: password, then an authenticator app code. Accounts are made with `yarn admin:create`. */
@ApiTags('Admin sign-in')
@Controller('admin/auth')
export class AdminAuthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: SessionService,
    private readonly redis: RedisService,
    private readonly audit: AuditService,
  ) {}

  @ApiOperation({ summary: 'Step 1: password. Returns the next step: totp-setup or totp-verify' })
  @BodyDoc(loginSchema)
  @Access('public')
  @RateLimit(20, 900)
  @HttpCode(200)
  @Post('login')
  async login(
    @Body(zod(loginSchema)) body: z.infer<typeof loginSchema>,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    // Per IP and email, so an outsider cannot lock a colleague out from elsewhere.
    await this.redis.limit(`admin-login:${req.ip}:${body.email}`, 5, 900, 'TOO_MANY_ATTEMPTS', 'Too many attempts. Please wait 15 minutes.');
    await this.redis.limit(`admin-login:${body.email}`, 50, 3600, 'TOO_MANY_ATTEMPTS', 'Too many attempts. Please try again later.');
    const user = await this.prisma.user.findUnique({ where: { email: body.email } });
    const ok = await verifyPassword(body.password, user?.role === 'admin' ? user.passwordHash : null);
    if (!ok || !user) {
      await this.audit.log({ userId: user?.id, ip: req.ip }, 'admin-sign-in-failed', 'user', user?.id);
      throw new ApiError(401, 'INVALID_CREDENTIALS', 'The email or password is not correct.');
    }
    const { csrfToken } = await this.sessions.start(req, res, user, true);
    return { next: user.totpEnabledAt ? 'totp-verify' : 'totp-setup', csrfToken };
  }

  @ApiOperation({ summary: 'Step 2, first sign-in only: get the authenticator secret' })
  @Access('admin-pending')
  @HttpCode(200)
  @Post('totp/setup')
  async setup(@Auth() a: AuthContext) {
    const secret = newTotpSecret();
    const r = await this.prisma.user.updateMany({
      where: { id: a.userId, totpEnabledAt: null },
      data: { totpSecretEnc: encrypt(secret), totpLastStep: null },
    });
    if (!r.count) throw conflict('ALREADY_SET_UP', 'An authenticator app is already connected.');
    const label = encodeURIComponent(`ClinicsRx:${a.email}`);
    return { secret, otpauthUrl: `otpauth://totp/${label}?secret=${secret}&issuer=ClinicsRx&algorithm=SHA1&digits=6&period=30` };
  }

  @ApiOperation({ summary: 'Step 3: authenticator code. Completes the sign-in' })
  @BodyDoc(codeSchema)
  @Access('admin-pending')
  @HttpCode(200)
  @Post('totp/verify')
  async verify(
    @Auth() a: AuthContext,
    @Body(zod(codeSchema)) body: z.infer<typeof codeSchema>,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.redis.limit(`totp:${a.userId}`, 5, 300, 'TOO_MANY_ATTEMPTS', 'Too many attempts. Please wait 5 minutes.');
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: a.userId } });
    const step = user.totpSecretEnc ? checkTotp(decrypt(user.totpSecretEnc), body.code) : null;
    const used =
      step !== null &&
      (await this.prisma.user.updateMany({
        // Each code works once.
        where: { id: user.id, OR: [{ totpLastStep: null }, { totpLastStep: { lt: step } }] },
        data: { totpLastStep: step, totpEnabledAt: user.totpEnabledAt ?? new Date(), lastLoginAt: new Date() },
      }));
    if (!used || !used.count) {
      await this.audit.log({ userId: user.id, ip: req.ip }, 'admin-code-failed', 'user', user.id);
      throw new ApiError(401, 'INVALID_CODE', 'That code is not correct.');
    }
    const { signedInAt, csrfToken } = await this.sessions.start(req, res, user);
    await this.audit.log({ userId: user.id, ip: req.ip }, 'admin-sign-in', 'user', user.id);
    return { email: user.email, signedInAt, role: user.role, csrfToken };
  }
}
