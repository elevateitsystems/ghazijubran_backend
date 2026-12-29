import { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { env, webOrigins } from './config/env';

/** Shared by the server and the tests, so tests run with the real settings. */
export function setupApp(app: NestExpressApplication) {
  app.set('trust proxy', env().TRUST_PROXY_HOPS);
  app.disable('x-powered-by');
  app.use(helmet({ crossOriginResourcePolicy: { policy: 'same-site' } }));
  app.use(cookieParser());
  app.useBodyParser('json', { limit: '1mb' });
  app.enableCors({
    origin: webOrigins(),
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE'],
    allowedHeaders: ['Content-Type', 'X-CSRF-Token', 'Idempotency-Key'],
  });
  app.setGlobalPrefix('api/v1');
  app.enableShutdownHooks();
}

export function apiDocument(app: NestExpressApplication) {
  return SwaggerModule.createDocument(
    app,
    new DocumentBuilder()
      .setTitle('ClinicsRx API')
      .setDescription('Success: { data, meta? }. Errors: { error: { code, message, fields? } }. Signed-in requests that change data also need the X-CSRF-Token header (from GET /auth/session or the crx_csrf cookie). Example responses are in docs/API_SPECIFICATION.md.')
      .setVersion('1.0')
      .addCookieAuth('crx_session')
      .build(),
  );
}
