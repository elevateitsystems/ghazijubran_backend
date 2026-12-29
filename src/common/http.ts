import {
  ArgumentsHost,
  CallHandler,
  Catch,
  ExceptionFilter,
  ExecutionContext,
  HttpException,
  Injectable,
  Logger,
  NestInterceptor,
  NestMiddleware,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import { NextFunction, Request, Response } from 'express';
import { MulterError } from 'multer';
import { map } from 'rxjs';
import { ApiError } from './errors';

const CODES: Record<number, string> = {
  400: 'BAD_REQUEST',
  401: 'UNAUTHENTICATED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'CONFLICT',
  413: 'FILE_TOO_LARGE',
  415: 'UNSUPPORTED_TYPE',
  422: 'VALIDATION_ERROR',
  429: 'RATE_LIMITED',
};

@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  private readonly log = new Logger('Error');

  catch(e: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    if (res.headersSent) return;
    let status = 500;
    let code = 'INTERNAL_ERROR';
    let message = 'Something went wrong. Please try again.';
    let fields: Record<string, string> | undefined;

    if (e instanceof ApiError) {
      status = e.getStatus();
      ({ code, message, fields } = e);
    } else if (e instanceof MulterError) {
      status = e.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
      code = CODES[status];
      message = status === 413 ? 'The file is too large.' : 'The upload could not be read.';
    } else if (e instanceof HttpException) {
      status = e.getStatus();
      code = CODES[status] ?? (status < 500 ? 'BAD_REQUEST' : 'INTERNAL_ERROR');
      if (status === 404) message = 'Not found.';
      else if (status < 500) message = 'The request could not be read.';
    } else if ((e as { type?: string })?.type?.startsWith('entity.')) {
      // body-parser: unreadable or oversized JSON
      status = (e as { status?: number }).status ?? 400;
      code = status === 413 ? 'REQUEST_TOO_LARGE' : 'BAD_REQUEST';
      message = 'The request could not be read.';
    }
    if (status >= 500) {
      // Database errors can quote the values involved, so only the type,
      // error code and stack frames are logged, never the message.
      const err = e as { name?: string; code?: string; stack?: string };
      const frames = err?.stack?.split('\n').filter((l) => /^\s+at /.test(l)).slice(0, 8).join('\n');
      this.log.error(`${res.locals.requestId} ${err?.name ?? 'Error'} ${err?.code ?? ''}\n${frames ?? ''}`);
    }
    res.status(status).json({ error: { code, message, ...(fields && { fields }) } });
  }
}

/** Return this from a handler to add paging details next to `data`. */
export class Paged<T> {
  constructor(
    readonly data: T,
    readonly meta: { page: number; pageSize: number; total: number },
  ) {}
}

@Injectable()
export class DataInterceptor implements NestInterceptor {
  intercept(ctx: ExecutionContext, next: CallHandler) {
    const res = ctx.switchToHttp().getResponse<Response>();
    return next.handle().pipe(
      map((value) => {
        if (value === undefined || res.statusCode === 204) return undefined;
        if (value instanceof Paged) return { data: value.data, meta: value.meta };
        return { data: value };
      }),
    );
  }
}

/** Logs method, route and timing. Never the query, body or IDs of a person. */
@Injectable()
export class RequestLogMiddleware implements NestMiddleware {
  private readonly log = new Logger('HTTP');

  use(req: Request, res: Response, next: NextFunction) {
    const start = process.hrtime.bigint();
    const requestId = randomUUID();
    res.locals.requestId = requestId;
    res.setHeader('X-Request-Id', requestId);
    // Everything here is personal or changes; public catalog routes override it.
    res.setHeader('Cache-Control', 'no-store');
    res.on('finish', () => {
      const ms = Number(process.hrtime.bigint() - start) / 1e6;
      const route = (req.route as { path?: string } | undefined)?.path ?? '(unmatched)';
      this.log.log(`${requestId} ${req.method} ${route} ${res.statusCode} ${ms.toFixed(0)}ms`);
    });
    next();
  }
}
