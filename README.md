# ClinicsRx backend

API for the ClinicsRx website, patient portal and admin console. NestJS, PostgreSQL (Prisma) and Redis. MD Integrations (MDI) provides the clinicians; Stripe takes payments.

What to build and why is in [docs/](docs/README.md). What was decided while building is in [docs/IMPLEMENTATION_NOTES.md](docs/IMPLEMENTATION_NOTES.md).

## Start

```bash
yarn install
cp .env.example .env          # then fill in DATABASE_URL, DATA_ENCRYPTION_KEY and APP_SECRET
docker compose up -d redis
yarn db:migrate
yarn db:seed                  # catalog, questions and pages; safe to run again
yarn admin:create you@example.com "Your Name"
yarn start:dev
```

The API is at `http://localhost:4000/api/v1`. Its reference is at `http://localhost:4000/api/docs` (development only). Without email settings, sign-in codes are printed in the log.

## Test

The end-to-end tests use a throwaway PostgreSQL and Redis, never the ones in `.env`:

```bash
docker run -d --name clinicsrx-test-pg -p 127.0.0.1:55432:5432 -e POSTGRES_PASSWORD=test postgres:17-alpine
docker run -d --name clinicsrx-test-redis -p 127.0.0.1:56379:6379 redis:7-alpine
yarn typecheck && yarn test && yarn test:e2e
```

## Where things are

| Path | Contents |
|---|---|
| `src/common` | Access rules, sessions, CSRF, encryption, rate limits, errors, audit log |
| `src/config/env.ts` | Every setting, checked at start |
| `src/modules/*` | One folder per feature |
| `src/jobs` | Background work and schedules |
| `prisma` | Database schema, migrations, seed data |

A new route needs `@Access('public' | 'member' | 'admin' …)`. Without it the route answers 404.

## Go live

1. Set every value in `.env.example` with `APP_ENV=production`. Keep a safe copy of `DATA_ENCRYPTION_KEY`.
2. Run `yarn build`, `yarn config:check`, `yarn db:migrate`, `yarn db:seed`, `yarn admin:create`.
3. Set `mdi_offering_id` on each product (from the MDI dashboard). A case for a product without one is held for staff.
4. Add the two webhooks shown in `.env.example`.
5. Turn on database backups.

In the Docker image use `npx prisma migrate deploy`, `node dist/cli/seed.js` and `node dist/cli/create-admin.js`.

A push to `main` deploys automatically (`.github/workflows/deploy.yml`).
