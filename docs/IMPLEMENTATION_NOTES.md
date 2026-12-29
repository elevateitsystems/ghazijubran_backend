# Implementation notes

What the backend does where the other documents left a choice open, and what still needs an answer. Written 29 December 2026.

## Decisions used

| Topic | Built as | Question |
|---|---|---|
| Care platform | MD Integrations. It owns clinicians, reviews, prescriptions and pharmacy orders. We send the intake and copy the state back after each webhook and every 10 minutes. | Q1 |
| Payment | The card is saved at intake. The whole plan is charged once, when a provider approves. A declined card creates a portal task. | B |
| Renewal, pause, cancel | No automatic renewal. Pause and cancel are requests that staff close. Refunds are made in Stripe. | Q7 |
| "Priced after review" products | Accepted without a card. There is no charge flow yet. | Q8 |
| Patient sign-in | Email code: 6 digits, 10 minutes, 5 tries. | C |
| Staff sign-in | Password plus authenticator app. One admin role, which can read clinical details but not change them. | C, H |
| Email change | Takes effect after a code sent to the new address is entered. | |
| Refill request | Staff are notified and follow up in MDI. Significant side effects go to the escalation address. | Q27 |
| Free calls | Our own slots, Monday to Friday, with a calendar invite by email. No calendar system is connected. | Q28 |
| Text messages | The choice is saved, but nothing is sent. | Q30 |

## Endpoints added to the 51 in the API specification

| Endpoint | Purpose |
|---|---|
| `POST /admin/auth/login`, `/admin/auth/totp/setup`, `/admin/auth/totp/verify` | Staff sign-in |
| `POST /me/email/confirm` | Confirm a new email address |
| `POST /me/payment-method/setup` | Add or replace a card |
| `POST /me/case/video-link` | Fresh video visit link |
| `GET /me/attachments/:id/download` | Open a message attachment |
| `GET /admin/subscription-requests`, `POST /admin/subscription-requests/:id/resolve` | Pause and cancel requests |
| `POST /admin/cases/:id/resend` | Send a refused case to MDI again |
| `POST /webhooks/stripe`, `POST /webhooks/mdi`, `GET /health` | Machines only |

## What the frontend must do

- Send cookies with every request, and `X-CSRF-Token` with every signed-in change. The token is in the sign-in response, `GET /auth/session` and the `crx_csrf` cookie (`__Host-crx_csrf` when live).
- Serve the API under the website's own address (a rewrite of `/api/v1`), so cookies are first-party.
- Upload files first (`POST /files`), then send their IDs.
- Send an `Idempotency-Key` with the intake. If `payment.required` is true, confirm `clientSecret` with Stripe Elements.
- Handle `409 SIGN_IN_REQUIRED` at intake: that email already has an account.
- Build the admin sign-in screens.

## To confirm with MD Integrations

1. The sandbox address and credentials, and an offering ID for each product.
2. The webhook signature header name, and which IDs each event carries. Without an ID we check every open case.
3. The field name for message text. The published request lists only `files`; we send `text`.
4. The full list of case statuses and message `user_type` values. An unknown status leaves the case unchanged.
5. Who bills the patient for the visit.
6. "Work" phones are sent as home, and "prefer not to say" as gender 0, because MDI has no such values.

## Before real patients

- Clinical staff approve the questionnaire (Q14) and the business approves the prices (Q6). Both are the website's samples.
- A lawyer approves the legal pages (Q34). Changes need a new version number, since each consent stores the version shown.
- Signed HIPAA agreements with the hosting, storage, email and Stripe accounts, as counsel advises.
- An independent security test.
