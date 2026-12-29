import { writeFileSync } from 'fs';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from '../app.module';
import { apiDocument, setupApp } from '../app.setup';

/** Writes openapi.json, from which the frontend can generate types. Needs no database. */
async function main() {
  // Placeholders: nothing is connected to or encrypted here.
  Object.assign(process.env, { APP_ENV: 'development', STORAGE_DRIVER: 'local', STRIPE_ENABLED: 'false', MDI_ENABLED: 'false', DATABASE_URL: 'none', DATA_ENCRYPTION_KEY: Buffer.alloc(32).toString('base64'), APP_SECRET: 'x'.repeat(32) });
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { logger: false, preview: true });
  setupApp(app);
  writeFileSync('openapi.json', JSON.stringify(apiDocument(app), null, 2) + '\n');
  console.log('Wrote openapi.json');
  process.exit(0);
}
void main();
