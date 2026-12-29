# Backend development roadmap

No time estimates are given: they depend on the team and on answers that are still missing. The frontend does not require a particular backend language or framework.

## Phase 0 — Decisions (before coding)

- Answer the **Blocking** questions in [OPEN_QUESTIONS.md](OPEN_QUESTIONS.md), starting with `Q1` (care platform), `Q5` (charging), `Q11` (admin access) and `Q34` (compliance).
- Get sandbox access to the care platform, payment, email and calendar services.
- Agree the API conventions and endpoint list.

**Done when:** data ownership is written down for every entity.

## Phase 1 — Project setup

- Repository, framework, database, migrations.
- Configuration through environment variables; secrets in a secret store.
- Error format, request validation, request logging **without patient data**, health check, rate limiting.
- OpenAPI file (proposed) so both sides can generate types.

**Done when:** a health endpoint runs in a test environment with CI.

## Phase 2 — Database and models

- Tables from [DATABASE_DESIGN.md](DATABASE_DESIGN.md), adjusted for `Q1`, `Q2`, `Q20`.
- Encryption for health data, audit log.
- Seed data from `src/lib/mock/` (skip the inconsistencies listed in the database document).

**Done when:** migrations run from empty and seed data loads.

## Phase 3 — Authentication and authorization

- AUTH-01 to AUTH-04: emailed code, session cookie, CSRF, rate limits.
- Admin sign-in and roles (`Q11`).
- Ownership checks on every member query.

**Done when:** tests show one patient cannot read another's records and a member cannot call admin endpoints.

## Phase 4 — Core read APIs

In this order, because it unblocks the frontend fastest:

1. Catalog: CAT-01 to CAT-05 (and CNT-01 to CNT-04 if wanted).
2. Portal reads: ME-01, ME-04, CARE-01 to CARE-03, DOC-01, MSG-01, MSG-05.
3. Admin reads: ADM-01 to ADM-05, ADM-08, ADM-10.

**Done when:** responses match the TypeScript types in `src/lib/types/`.

## Phase 5 — Business logic and writes

1. Simple writes: CON-01, ME-02, ME-03, ADM-09, ADM-11.
2. Files: FILE-01, DOC-02, DOC-03, with scanning and private storage.
3. Messaging: MSG-02 to MSG-04, MSG-06, ADM-06, ADM-07.
4. Intake: INT-01 to INT-03, with server-side eligibility, critical-answer and price checks.
5. Care requests: CARE-04, ME-05, ME-06.

**Done when:** every validation rule in the API specification has a test.

## Phase 6 — Integrations

| Integration | Needed for | Question |
|---|---|---|
| Email (and SMS) | sign-in codes, confirmations, alerts | `Q30` |
| Care platform | cases, providers, prescriptions, questionnaires, webhooks | `Q1`, `Q3` |
| Payments | checkout, subscriptions | `Q4`, `Q5` |
| Calendar | BKG-01 to BKG-03 | `Q28` |
| Identity check | ID verification | `Q18` |
| Video visits | states that require them | `Q19` |
| Pharmacy and carrier | orders, tracking | `Q36` |

Email is needed already in Phase 3. Lab ordering is a later addition only if confirmed (`Q25`).

**Done when:** each works in its sandbox, and webhooks are verified and safe to receive twice.

## Phase 7 — Frontend integration (both developers)

Follow [FRONTEND_BACKEND_INTEGRATION.md](FRONTEND_BACKEND_INTEGRATION.md), one area at a time:

1. Catalog → 2. Sign-in → 3. Portal reads → 4. Contact and booking → 5. Portal writes and uploads → 6. Intake and payment → 7. Admin.

**Done when:** no page imports sample data and the section 12 checklist is complete.

## Phase 8 — Testing and validation

- Unit and integration tests for rules and permissions.
- End to end: intake (eligible, not eligible, warn, stop, video state), sign-in, messaging, upload, refill, pause and cancel, booking conflict.
- Security review: access between patients, admin protection, file handling, rate limits, secrets, logs.
- Payment failure, duplicate submit and webhook replay.
- Clinical and legal review of questionnaire, consent and legal text.

**Done when:** the client signs off on the test environment.

## Phase 9 — Deployment

- Separate environments, HTTPS, domains and cookie settings (`Q35`).
- Backups with a tested restore, monitoring, alerts, log retention.
- Production keys, email domain verification, webhook addresses.
- `next build` must be able to reach the catalog API (see the integration guide, section 5).
- Replace all sample data; confirm no demo sign-in remains.
- Rollback plan.

**Done when:** a smoke test passes in production.
