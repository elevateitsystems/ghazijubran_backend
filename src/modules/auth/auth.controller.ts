import { Body, Controller, Get, HttpCode, Post, Req, Res } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Request, Response } from 'express';
import { z } from 'zod';
import { Access, Auth, RateLimit } from '../../common/access';
import { AuditService } from '../../common/audit';
import { ApiError } from '../../common/errors';
import { RedisService } from '../../common/redis';
import { AuthContext, SessionService } from '../../common/session';
import { BodyDoc, digits, email, zod } from '../../common/validation';
import { JobsService } from '../../jobs/jobs';
import { PrismaService } from '../../prisma/prisma.service';
import { CODE_MINUTES, OtpService } from './otp.service';

const requestSchema = z.object({ email });
const verifySchema = z.object({ email, code: digits(6, 'Enter the 6-digit code.') });

@ApiTags('Authentication')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly otp: OtpService,
    private readonly sessions: SessionService,
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly jobs: JobsService,
    private readonly audit: AuditService,
  ) {}

  @ApiOperation({ summary: 'AUTH-01 Request a sign-in code' })
  @BodyDoc(requestSchema)
  @Access('public')
  @RateLimit(20, 600)
  @HttpCode(202)
  @Post('otp/request')
  async request(@Body(zod(requestSchema)) body: z.infer<typeof requestSchema>) {
    await this.redis.limit(`otp-send:${body.email}`, 5, 3600);
    await this.jobs.add('auth.sign-in-code', { email: body.email });
    return { sent: true, expiresInSeconds: CODE_MINUTES * 60 };
  }

  @ApiOperation({ summary: 'AUTH-02 Verify the code and sign in' })
  @BodyDoc(verifySchema)
  @Access('public')
  @RateLimit(30, 600)
  @HttpCode(200)
  @Post('otp/verify')
  async verify(
    @Body(zod(verifySchema)) body: z.infer<typeof verifySchema>,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const userId = await this.otp.consume(body.email, body.code, 'sign_in');
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    // The address may have changed since the code was sent.
    if (user?.email !== body.email || user.role !== 'member') throw new ApiError(401, 'INVALID_CODE', 'That code is not correct.');
    const { signedInAt, csrfToken } = await this.sessions.start(req, res, user);
    await this.prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: signedInAt } });
    await this.audit.log({ userId: user.id, ip: req.ip }, 'sign-in', 'user', user.id);
    return { email: user.email, signedInAt, role: user.role, csrfToken };
  }

  @ApiOperation({ summary: 'AUTH-03 Current session' })
  @Access('session')
  @Get('session')
  session(@Auth() a: AuthContext, @Req() req: Request) {
    return {
      email: a.email,
      signedInAt: a.signedInAt,
      role: a.role,
      firstName: a.firstName ?? a.name ?? '',
      lastName: a.lastName ?? '',
      csrfToken: this.sessions.csrfFor(req),
    };
  }

  @ApiOperation({ summary: 'AUTH-04 Sign out' })
  @Access('session')
  @HttpCode(204)
  @Post('logout')
  async logout(@Auth() a: AuthContext, @Res({ passthrough: true }) res: Response) {
    await this.sessions.end(a, res);
  }
}
