import { Injectable } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { CookieOptions, Request, Response } from 'express';
import { env, isLive } from '../config/env';
import { PrismaService } from '../prisma/prisma.service';
import { keyedHash, randomToken, safeEqual, sha256 } from './crypto';

export interface AuthContext {
  sessionId: string;
  userId: string;
  email: string;
  role: UserRole;
  mfaPending: boolean;
  signedInAt: Date;
  patientId?: string;
  firstName?: string;
  lastName?: string;
  name?: string;
}

const PENDING_MINUTES = 10;
// The __Host- prefix makes browsers insist on Secure, Path=/ and no Domain.
export const cookieName = (base: string) => (isLive() ? `__Host-${base}` : base);
const SESSION = 'crx_session';
const CSRF = 'crx_csrf';

@Injectable()
export class SessionService {
  constructor(private readonly prisma: PrismaService) {}

  private options(httpOnly: boolean, maxAge?: number): CookieOptions {
    return { httpOnly, secure: isLive(), sameSite: 'lax', path: '/', maxAge };
  }
  private token(req: Request): string | undefined {
    const v = (req.cookies as Record<string, unknown> | undefined)?.[cookieName(SESSION)];
    return typeof v === 'string' && v.length <= 100 ? v : undefined;
  }

  async read(req: Request): Promise<AuthContext | undefined> {
    const token = this.token(req);
    if (!token) return undefined;
    const s = await this.prisma.session.findUnique({
      where: { tokenHash: sha256(token) },
      include: { user: { include: { patient: { select: { id: true, firstName: true, lastName: true } } } } },
    });
    if (!s || s.revokedAt || s.expiresAt <= new Date()) return undefined;
    return {
      sessionId: s.id,
      userId: s.userId,
      email: s.user.email,
      role: s.user.role,
      mfaPending: s.mfaPending,
      signedInAt: s.signedInAt,
      patientId: s.user.role === 'member' ? s.user.patient?.id : undefined,
      firstName: s.user.patient?.firstName,
      lastName: s.user.patient?.lastName,
      name: s.user.name ?? undefined,
    };
  }

  /** Always issues a new token, so a token known before sign-in is worthless after it. */
  async start(req: Request, res: Response, user: { id: string; role: UserRole }, mfaPending = false) {
    const old = this.token(req);
    const token = randomToken();
    const ms = mfaPending
      ? PENDING_MINUTES * 60_000
      : user.role === 'admin'
        ? env().ADMIN_SESSION_HOURS * 3_600_000
        : env().MEMBER_SESSION_DAYS * 86_400_000;
    const signedInAt = new Date();
    await this.prisma.$transaction([
      ...(old
        ? [this.prisma.session.updateMany({ where: { tokenHash: sha256(old), revokedAt: null }, data: { revokedAt: signedInAt } })]
        : []),
      this.prisma.session.create({
        data: { userId: user.id, tokenHash: sha256(token), mfaPending, signedInAt, expiresAt: new Date(signedInAt.getTime() + ms) },
      }),
    ]);
    const csrfToken = this.csrf(token);
    res.cookie(cookieName(SESSION), token, this.options(true, ms));
    res.cookie(cookieName(CSRF), csrfToken, this.options(false, ms));
    return { signedInAt, csrfToken };
  }

  private csrf(token: string) {
    return keyedHash('csrf', token);
  }
  csrfFor(req: Request) {
    const t = this.token(req);
    return t ? this.csrf(t) : undefined;
  }
  csrfMatches(req: Request): boolean {
    const sent = req.headers['x-csrf-token'];
    const expected = this.csrfFor(req);
    return typeof sent === 'string' && !!expected && safeEqual(sent, expected);
  }

  async end(auth: AuthContext, res: Response) {
    await this.prisma.session.updateMany({ where: { id: auth.sessionId }, data: { revokedAt: new Date() } });
    res.clearCookie(cookieName(SESSION), this.options(true));
    res.clearCookie(cookieName(CSRF), this.options(false));
  }

  async endOthers(userId: string, keepSessionId?: string) {
    await this.prisma.session.updateMany({
      where: { userId, revokedAt: null, ...(keepSessionId && { id: { not: keepSessionId } }) },
      data: { revokedAt: new Date() },
    });
  }
}
