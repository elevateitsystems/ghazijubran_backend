import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';
import { apiDocument, setupApp } from './app.setup';
import { env, isLive } from './config/env';

async function bootstrap() {
  const { PORT, APP_ENV } = env();
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { rawBody: true, bodyParser: true });
  setupApp(app);
  if (!isLive()) SwaggerModule.setup('api/docs', app, apiDocument(app));
  await app.listen(PORT, '0.0.0.0');
  // Longer than a proxy keeps idle connections, or it would sometimes answer 502.
  app.getHttpServer().keepAliveTimeout = 65_000;
  new Logger('Bootstrap').log(`ClinicsRx API (${APP_ENV}) on port ${PORT}`);
}

bootstrap().catch((e: Error) => {
  console.error(e.message);
  process.exit(1);
});
