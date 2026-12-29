import {
  applyDecorators,
  CanActivate,
  createParamDecorator,
  ExecutionContext,
  Injectable,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ApiCookieAuth } from '@nestjs/swagger';
import { Request } from 'express';
import { webOrigins } from '../config/env';
import { ApiError, forbidden, notFound, unauthenticated } from './errors';
import { RedisService } from './redis';
import { AuthContext, SessionService } from './session';

/**
 * public   no sign-in; a valid session is still recognised
 * member   signed-in patient
 * admin    staff who passed the second factor
 * admin-pending  staff who gave a password but no second factor yet
 * session  any full session
 * webhook  machine caller, verified by signature in the handler
 */
export type AccessLevel = 'public' | 'member' | 'admin' | 'admin-pending' | 'session' | 'webhook';
export const ACCESS = 'access';
const LIMITS = 'limits';

export const Access = (level: AccessLevel) =>
  applyDecorators(
    SetMetadata(ACCESS, level),
    ...(level === 'public' || level === 'webhook' ? [] : [ApiCookieAuth()]),
  );
/** Limits calls to one route, per person when signed in, otherwise per IP. */
export const RateLimit = (max: number, windowSeconds: number) =>
  SetMetadata(LIMITS, { max, windowSeconds });

export interface AuthedRequest extends Request {
  auth?: AuthContext;
}

const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);

@Injectable()
export class AccessGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly sessions: SessionService,
    private readonly redis: RedisService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const targets = [ctx.getHandler(), ctx.getClass()];
    const level = this.reflector.getAllAndOverride<AccessLevel | undefined>(ACCESS, targets);
    // Deny by default: a route that forgets to say who may call it is closed.
    if (!level) throw notFound();
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    if (level === 'webhook') return true;

    const unsafe = !SAFE.has(req.method);
    const origin = req.headers.origin;
    if (unsafe && origin && !webOrigins().includes(origin)) throw forbidden();

    const auth = await this.sessions.read(req);
    const csrfOk = !unsafe || (!!auth && this.sessions.csrfMatches(req));
    // On public routes an unprotected session is ignored rather than trusted.
    req.auth = level === 'public' && !csrfOk ? undefined : auth;

    const who = req.auth ? `u:${req.auth.userId}` : `ip:${req.ip}`;
    await this.redis.limit(`all:${who}`, req.auth ? 300 : 1200, 60);
    const limit = this.reflector.getAllAndOverride<{ max: number; windowSeconds: number } | undefined>(LIMITS, targets);
    if (limit) {
      const route = `${ctx.getClass().name}.${ctx.getHandler().name}`;
      await this.redis.limit(`${route}:${who}`, limit.max, limit.windowSeconds);
    }
    if (level === 'public') return true;

    if (!auth) throw unauthenticated();
    if (auth.mfaPending !== (level === 'admin-pending')) throw unauthenticated();
    if (level === 'member' && !auth.patientId) throw forbidden();
    if ((level === 'admin' || level === 'admin-pending') && auth.role !== 'admin') throw forbidden();
    if (!csrfOk) throw new ApiError(403, 'CSRF_FAILED', 'Refresh the page and try again.');
    return true;
  }
}

/** The signed-in person. Patient ID always comes from here, never from the request. */
export const Auth = createParamDecorator(
  (_: unknown, ctx: ExecutionContext) => ctx.switchToHttp().getRequest<AuthedRequest>().auth,
);
export const PatientId = createParamDecorator((_: unknown, ctx: ExecutionContext) => {
  const id = ctx.switchToHttp().getRequest<AuthedRequest>().auth?.patientId;
  if (!id) throw unauthenticated();
  return id;
});
export const CurrentActor = createParamDecorator((_: unknown, ctx: ExecutionContext) => {
  const req = ctx.switchToHttp().getRequest<AuthedRequest>();
  return { userId: req.auth?.userId, ip: req.ip };
});
