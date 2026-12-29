# API specification

> **Status:** the frontend calls **no API today**. Every endpoint, URL and error code here is a **proposal** built from what the screens need. Field names and validation rules are taken from the code. Change the design if the external platform (`Q1`) requires it, then adapt in `src/lib/api/`.

## Contents

- [Conventions](#conventions)
- [Endpoint index](#endpoint-index)
- [Authentication](#authentication) · [Catalog](#catalog-public) · [Content](#content-public-optional) · [Booking](#booking) · [Contact](#contact) · [Intake](#intake) · [File upload](#file-upload) · [Profile and subscription](#profile-and-subscription) · [Care](#care-case-prescription-orders-refills) · [Documents](#documents) · [Messaging](#messaging) · [Admin](#admin)
- [Not specified](#not-specified)

## Conventions

| Item | Proposal |
|---|---|
| Base URL | `{API_BASE_URL}/api/v1` (all paths below are relative to it) |
| Format | JSON, `camelCase` keys, matching the TypeScript types in `src/lib/types/` |
| Dates | Date only: `YYYY-MM-DD`. Date and time: ISO 8601 UTC, `2026-12-18T14:10:00Z` |
| Money | USD as a number in dollars (`135`), as the frontend expects |
| IDs | Strings. Human-readable where the UI prints them (`CRX-4021`, `ORD-88412`) |
| Auth | Session in an `HttpOnly`, `Secure`, `SameSite=Lax` cookie. State-changing requests also need CSRF protection |
| Access | **Public** = no sign-in · **Member** = signed-in patient, own records only · **Admin** = staff (`Q11`) |

### Success

```json
{ "data": { } }
```

Lists add paging information:

```json
{ "data": [], "meta": { "page": 1, "pageSize": 25, "total": 3 } }
```

### Errors

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Check the highlighted fields.",
    "fields": { "zip": "Enter a 5-digit ZIP code." }
  }
}
```

Use the frontend's field names as keys in `fields`, so messages can be shown under the right input.

**These apply to every endpoint** and are not repeated below:

| Status | `code` | When |
|---|---|---|
| 400 | `BAD_REQUEST` | Unreadable body or parameters |
| 401 | `UNAUTHENTICATED` | Member or Admin endpoint without a valid session |
| 403 | `FORBIDDEN` | Signed in but not allowed |
| 404 | `NOT_FOUND` | Unknown ID, **or a record that belongs to another patient** |
| 422 | `VALIDATION_ERROR` | A rule under "Validation" failed |
| 429 | `RATE_LIMITED` | Too many requests |
| 500 | `INTERNAL_ERROR` | Unexpected failure (never include patient data) |

Shared validation patterns used by the frontend (`src/lib/intake.ts`):

- Email: `^[^\s@]+@[^\s@]+\.[^\s@]{2,}$`
- ZIP: `^\d{5}(-\d{4})?$`

**Repeat every rule on the server.** Browser validation can be bypassed.

## Endpoint index

| ID | Method and path | Access |
|---|---|---|
| AUTH-01 | `POST /auth/otp/request` | Public |
| AUTH-02 | `POST /auth/otp/verify` | Public |
| AUTH-03 | `GET /auth/session` | Member |
| AUTH-04 | `POST /auth/logout` | Member |
| CAT-01 | `GET /categories` | Public |
| CAT-02 | `GET /categories/{slug}` | Public |
| CAT-03 | `GET /products` | Public |
| CAT-04 | `GET /products/{slug}` | Public |
| CAT-05 | `GET /states` | Public |
| CNT-01 | `GET /faqs` | Public |
| CNT-02 | `GET /posts` | Public |
| CNT-03 | `GET /posts/{slug}` | Public |
| CNT-04 | `GET /legal/{slug}` | Public |
| BKG-01 | `GET /booking/topics` | Public |
| BKG-02 | `GET /booking/availability` | Public |
| BKG-03 | `POST /bookings` | Public |
| CON-01 | `POST /contact-messages` | Public |
| INT-01 | `POST /intake/eligibility` | Public |
| INT-02 | `GET /intake/questionnaire` | Public |
| INT-03 | `POST /intake/submissions` | Public |
| FILE-01 | `POST /files` | Public (limited) or Member |
| ME-01 | `GET /me/profile` | Member |
| ME-02 | `PATCH /me/profile` | Member |
| ME-03 | `PATCH /me/preferences` | Member |
| ME-04 | `GET /me/subscription` | Member |
| ME-05 | `POST /me/subscription/pause` | Member |
| ME-06 | `POST /me/subscription/cancel` | Member |
| CARE-01 | `GET /me/case` | Member |
| CARE-02 | `GET /me/prescription` | Member |
| CARE-03 | `GET /me/orders` | Member |
| CARE-04 | `POST /me/refill-requests` | Member |
| DOC-01 | `GET /me/documents` | Member |
| DOC-02 | `POST /me/document-requests/{id}/submissions` | Member |
| DOC-03 | `GET /me/documents/{id}/download` | Member |
| MSG-01 | `GET /me/threads` | Member |
| MSG-02 | `POST /me/threads` | Member |
| MSG-03 | `POST /me/threads/{id}/messages` | Member |
| MSG-04 | `POST /me/threads/{id}/read` | Member |
| MSG-05 | `GET /me/unread-count` | Member |
| MSG-06 | `DELETE /me/messages/{id}` | Member |
| ADM-01 | `GET /admin/patients` | Admin |
| ADM-02 | `GET /admin/patients/{id}` | Admin |
| ADM-03 | `GET /admin/cases` | Admin |
| ADM-04 | `GET /admin/cases/{id}` | Admin |
| ADM-05 | `GET /admin/support/conversations` | Admin |
| ADM-06 | `POST /admin/support/conversations/{id}/messages` | Admin |
| ADM-07 | `POST /admin/support/conversations/{id}/read` | Admin |
| ADM-08 | `GET /admin/settings/notifications` | Admin |
| ADM-09 | `PUT /admin/settings/notifications` | Admin |
| ADM-10 | `GET /admin/settings/support-emails` | Admin |
| ADM-11 | `PUT /admin/settings/support-emails` | Admin |

---

## Authentication

Passwordless email code. Frontend: `src/components/portal/LoginForm.tsx`.

### AUTH-01 — Request a sign-in code
`POST /auth/otp/request` · Public · Login, step 1

Request:
```json
{ "email": "sample.patient@example.com" }
```
Response `202`:
```json
{ "data": { "sent": true, "expiresInSeconds": 600 } }
```
- **Validation:** `email` required, email pattern; trim and lowercase.
- **Errors:** `429` on repeated requests.
- **Security:** return the same answer whether or not the account exists. Rate-limit per email and IP.

### AUTH-02 — Verify the code and sign in
`POST /auth/otp/verify` · Public · Login, step 2

Request:
```json
{ "email": "sample.patient@example.com", "code": "482913" }
```
Response `200` (sets the session cookie):
```json
{ "data": { "email": "sample.patient@example.com", "signedInAt": "2026-12-26T09:00:00Z", "role": "member" } }
```
- **Validation:** `code` is exactly 6 digits.
- **Errors:** `401 INVALID_CODE`, `401 CODE_EXPIRED`, `429 TOO_MANY_ATTEMPTS`.
- The code is single-use (`Q10`).

### AUTH-03 — Current session
`GET /auth/session` · Member · Header button ("Member Login" / "Patient Portal"), route guard, sidebar

Response `200`:
```json
{ "data": { "email": "sample.patient@example.com", "signedInAt": "2026-12-26T09:00:00Z", "role": "member", "firstName": "Sample", "lastName": "Patient" } }
```
- **Errors:** `401` means signed out.

### AUTH-04 — Sign out
`POST /auth/logout` · Member · Sidebar and mobile top bar

Request body: none. Response `204`, cookie cleared.

---

## Catalog (public)

Types: `src/lib/types/catalog.ts`. Frontend access point: `src/lib/api/catalog.ts`.

### CAT-01 — List categories
`GET /categories` · Home, `/treatments`, header menu, intake goals, portal Shop

Response `200`:
```json
{
  "data": [
    {
      "slug": "weight-management",
      "name": "Weight management",
      "headline": "Personalized GLP-1 Treatments",
      "subline": "for weight management",
      "heroTitle": "Weight management care built around you",
      "heroDescription": "Personalized GLP-1 treatments reviewed by a U.S.-licensed provider…",
      "chips": ["Compounded Semaglutide", "Compounded Tirzepatide"],
      "image": "/images/cat-weight.jpg",
      "groups": [
        { "id": "glp-1", "title": "Weight management", "subtitle": "Personalized GLP-1 Treatments",
          "productSlugs": ["compounded-semaglutide", "compounded-tirzepatide"] }
      ],
      "faqIds": ["guaranteed", "fda-approved", "speak-with-provider"]
    }
  ]
}
```
- `slug` is a fixed TypeScript union of five values. A new category needs a frontend change (see the integration guide).
- Order matters: it is the display order.

### CAT-02 — One category
`GET /categories/{slug}` · `/treatments/[category]`

Path: `slug`. Response `200`: one object shaped as in CAT-01. **Errors:** `404`.

### CAT-03 — List products
`GET /products` · Home, `/treatments`, category pages, Shop, intake plan step

Query (all optional): `category` (slug), `slugs` (comma-separated; return in the order given).

Response `200`:
```json
{
  "data": [
    {
      "slug": "compounded-semaglutide",
      "name": "Compounded Semaglutide",
      "categorySlug": "weight-management",
      "form": "Weekly injection",
      "tagline": "Weekly GLP-1 for steady, sustainable loss.",
      "description": "A once-weekly compounded GLP-1 medication…",
      "image": "/images/cat-weight.jpg",
      "pricing": {
        "kind": "priced",
        "plans": [
          { "months": 6, "monthlyPrice": 135 },
          { "months": 3, "monthlyPrice": 160 },
          { "months": 2, "monthlyPrice": 169 },
          { "months": 1, "monthlyPrice": 179 }
        ]
      },
      "whatYouGet": ["Prescription dosed by a licensed U.S. provider"],
      "howToTake": ["Administered as a once-weekly subcutaneous injection…"],
      "sideEffects": { "intro": "Mostly mild and temporary:", "items": ["Nausea"] }
    }
  ]
}
```
`pricing` has three forms. Optional `groupLabel` sets the sub-group name (for example `"Hair loss"`).
```json
{ "kind": "priced", "plans": [ { "months": 1, "monthlyPrice": 49 } ] }
{ "kind": "after-review" }
{ "kind": "unavailable", "reason": "This treatment isn't offered online right now." }
```
- `months` is one of 1, 2, 3, 6, 12. The frontend shows only the lengths in `ENABLED_PLAN_DURATIONS` (6, 3, 2, 1) (`Q6`).

### CAT-04 — One product
`GET /products/{slug}` · `/treatments/[category]/[product]`

Path: `slug`. Response `200`: one object shaped as in CAT-03. **Errors:** `404`. The page also shows "not found" if the product is not in the category in the URL.

### CAT-05 — State availability
`GET /states` · Category pages, booking form, intake

Response `200` (50 states and DC):
```json
{
  "data": [
    { "code": "FL", "name": "Florida", "available": true, "requiresVideoVisit": false },
    { "code": "TX", "name": "Texas", "available": false, "requiresVideoVisit": false }
  ]
}
```
- The frontend has one value per state, not per treatment (`Q13`).

---

## Content (public, optional)

Needed **only if** content moves out of the code (`Q33`). Types: `src/lib/mock/content.ts`.

### CNT-01 — FAQs
`GET /faqs` · `/faq`, FAQ blocks on many pages, search. Optional query `ids` (comma-separated, order kept).

```json
{ "data": [ { "id": "guaranteed", "question": "Is treatment guaranteed?", "answer": "No. Treatment is prescribed only when…" } ] }
```
`id` is used in links such as `/faq#fda-approved`; keep IDs stable.

### CNT-02 — Blog posts
`GET /posts` · `/blog`, search. Category filtering is done in the browser.

```json
{ "data": [ { "slug": "understanding-compounded-medications", "title": "Understanding compounded medications",
  "excerpt": "What compounding means…", "category": "Treatments", "readMinutes": 6,
  "publishedAt": "2026-11-28", "image": "/images/cat-weight.jpg" } ] }
```

### CNT-03 — One blog post
`GET /posts/{slug}` · `/blog/[slug]`. Same fields plus `body`. **Errors:** `404`.

```json
{ "data": { "slug": "how-online-provider-review-works", "title": "How online provider review works, step by step",
  "excerpt": "What happens after you submit your intake…", "category": "Getting started", "readMinutes": 5,
  "publishedAt": "2026-12-10", "image": "/images/why-delivery.jpg",
  "body": [ { "heading": "1. You share your health story", "paragraphs": ["A short online intake covers…"] } ] } }
```

### CNT-04 — Legal page
`GET /legal/{slug}` · `/legal/[slug]`. Slugs: `privacy-policy`, `terms-of-service`, `hipaa-notice`, `telehealth-consent`, `cancellation-policy`.

```json
{ "data": { "slug": "privacy-policy", "title": "Privacy Policy", "summary": "How ClinicsRx collects, uses and protects your information." } }
```
The frontend has no legal body text yet. Adding it means a new `body` field and a frontend change.

---

## Booking

Frontend: `src/components/booking/BookingFlow.tsx`, types in `src/lib/mock/booking.ts`. Likely backed by a calendar service (`Q28`).

### BKG-01 — Call topics
`GET /booking/topics` · `/book-a-call`, step 1. Optional: may stay in code.

```json
{ "data": [ { "id": "getting-started", "label": "Getting started", "description": "How the online intake and provider review work" } ] }
```
Current IDs: `getting-started`, `treatment-options`, `pricing`, `existing-patient`.

### BKG-02 — Available slots
`GET /booking/availability` · `/book-a-call`, step 2

Query: `date` (`YYYY-MM-DD`, required), `timeZone` (IANA name, required).

```json
{ "data": [
  { "start": "2026-12-28T15:00:00Z", "available": true },
  { "start": "2026-12-28T15:30:00Z", "available": false }
] }
```
- **Current demo rules:** weekdays only; 30-minute steps from 09:00 to 17:00 in the visitor's time zone; bookable from tomorrow to 45 days ahead. Real hours must come from the business (`Q28`).
- **Validation:** date inside the window; valid time zone. A weekend returns `[]`.

### BKG-03 — Create a booking
`POST /bookings` · `/book-a-call`, review step

```json
{
  "topicId": "pricing",
  "slotStart": "2026-12-28T15:00:00Z",
  "timeZone": "America/New_York",
  "contactMethod": "phone",
  "firstName": "Sample",
  "lastName": "Visitor",
  "email": "visitor@example.com",
  "phone": "(555) 555-0100",
  "state": "FL",
  "notes": "Question about plan lengths",
  "consent": true
}
```
Response `201`:
```json
{ "data": { "id": "bk_01", "status": "confirmed", "slotStart": "2026-12-28T15:00:00Z", "durationMinutes": 15, "meetingUrl": null } }
```
- **Validation:** `topicId`, `slotStart`, `timeZone`, `firstName`, `lastName`, `email` required; `contactMethod` is `video` or `phone`; `phone` needs at least 10 digits when `contactMethod` is `phone`; `state` and `notes` optional; `consent` must be `true`.
- **Errors:** `409 SLOT_TAKEN` (frontend should reload slots).
- Send a confirmation email with calendar invite (the UI promises one).

---

## Contact

### CON-01 — Send a contact message
`POST /contact-messages` · `/contact` (`src/components/site/ContactForm.tsx`)

```json
{ "name": "Sample Visitor", "email": "visitor@example.com", "topic": "shipping", "message": "Where can I see my tracking number?", "privacyConfirmed": true }
```
Response `201`:
```json
{ "data": { "id": "msg_contact_01", "received": true } }
```
- **Validation:** `name` required; `email` pattern; `topic` one of `general`, `treatments`, `account`, `shipping`, `partnership`; `message` at least 10 characters after trimming; `privacyConfirmed` must be `true` (the user confirms there is no medical information).
- Add spam protection and a maximum length (`Q29`).

---

## Intake

Frontend: `src/components/intake/`, types in `src/lib/types/intake.ts`. The visitor is **not signed in**. All branching happens in the browser today; **the server must re-check eligibility, answers, price and consent.**

### INT-01 — Check eligibility
`POST /intake/eligibility` · Intake step 1

```json
{ "stateCode": "FL", "dateOfBirth": "1986-04-12" }
```
```json
{ "data": { "eligible": true, "reason": null, "requiresVideoVisit": false } }
```
When not eligible: `{ "eligible": false, "reason": "state" }` or `"age"`.
- **Validation:** both required; valid date; age 120 or less (typo check); eligible only at 18 or older in an available state (`Q15`).

### INT-02 — Questionnaire
`GET /intake/questionnaire` · Intake medical questions

Query: `goal` (category slug, required), `product` (slug, optional). The product is chosen **after** the questions, unless the visitor arrived from a product link.

```json
{
  "data": {
    "id": "qn_sample", "version": 1,
    "questions": [
      {
        "id": "thyroid-history", "type": "single", "required": true,
        "title": "Do you or a close family member have a history of medullary thyroid cancer or MEN2?",
        "helper": "This helps your provider decide whether this treatment is safe for you.",
        "options": [
          { "id": "no", "label": "No" },
          { "id": "not-sure", "label": "I'm not sure", "critical": "warn" },
          { "id": "yes", "label": "Yes", "critical": "stop" }
        ],
        "criticalMessage": "Your answer flags an important medical consideration…"
      }
    ]
  }
}
```
`type` is one of the nine the frontend renders:

| `type` | Answer value | Extra properties | Frontend rule |
|---|---|---|---|
| `single` | option id | `options` | one choice if required |
| `multiple` | array of option ids | `options[].exclusive` | at least one if required |
| `yes-no` | `"yes"` / `"no"` | `extraField {label, placeholder}` | text required when "yes" and `extraField` exists |
| `short-text` | string | `inputLabel`, `placeholder` | non-empty if required |
| `long-text` | string | `inputLabel` | non-empty if required |
| `number` | numeric string | `unit`, `min`, `max` | within min/max |
| `date` | `YYYY-MM-DD` | `inputLabel` | not in the future |
| `file` | file id | — | PDF or image, up to 10 MB |
| `signature` | typed name | — | at least two words (checked even if not required) |

`critical`: `warn` shows a notice and lets the patient continue; `stop` ends online care. The frontend applies it only to `single` answers, **not** to `multiple`.

### INT-03 — Submit the intake
`POST /intake/submissions` · Intake checkout ("Submit case for review"), and after the video screen where required

```json
{
  "stateCode": "FL",
  "dateOfBirth": "1986-04-12",
  "goal": "weight-management",
  "questionnaireId": "qn_sample",
  "questionnaireVersion": 1,
  "answers": [
    { "questionId": "thyroid-history", "value": "no" },
    { "questionId": "symptoms", "value": ["fatigue"] },
    { "questionId": "prescriptions", "value": "yes", "details": "Lisinopril 10 mg daily" },
    { "questionId": "lab-results", "value": "file_123" },
    { "questionId": "signature", "value": "Sample Patient" }
  ],
  "health": {
    "heightFt": "5", "heightIn": "7", "weight": "190",
    "bpSystolic": "124", "bpDiastolic": "78",
    "medications": "Lisinopril 10 mg daily", "conditions": "Mild hypertension", "allergies": "Penicillin",
    "pregnant": "no"
  },
  "details": {
    "firstName": "Sample", "lastName": "Patient", "email": "sample.patient@example.com",
    "gender": "female", "phone": "3055550148", "phoneType": "cell",
    "line1": "1200 Sample Oak Ave", "line2": "Apt 4B", "city": "Miami", "zip": "33131",
    "emailOptIn": true, "smsOptIn": false
  },
  "idFileId": "file_456",
  "selection": { "productSlug": "compounded-semaglutide", "months": 6 },
  "consents": { "telehealth": true, "terms": true }
}
```
Response `201`:
```json
{ "data": { "submissionId": "sub_01", "caseId": "CRX-4021", "status": "created", "requiresVideoVisit": false } }
```
**Validation**

| Field | Rule |
|---|---|
| `details.firstName`, `lastName`, `line1`, `city` | required |
| `details.email` | email pattern |
| `details.gender` | `female`, `male`, `prefer-not` (`Q16`) |
| `details.phone` | optional; exactly 10 digits if given; required if `smsOptIn` |
| `details.phoneType` | `cell`, `home`, `work`; required if `phone` given |
| `details.zip` | ZIP pattern |
| `health.heightFt` | integer 3–8 |
| `health.heightIn` | optional integer 0–11 |
| `health.weight` | 70–700 (lb) |
| `health.bpSystolic`, `bpDiastolic` | asked only for `weight-management` and `hormone-therapy`; optional, but if either is given: 70–250 and 40–150 |
| `health.medications`, `conditions`, `allergies` | required text ("None" allowed) |
| `health.pregnant` | `yes` or `no` |
| `answers` | by question rules above; reject a `stop` answer |
| `idFileId` | required |
| `selection.productSlug` | required, exists, not `unavailable`, in category `goal` |
| `selection.months` | a sold plan length; `null` for `after-review` |
| `consents.telehealth`, `terms` | both `true` |

- **Errors:** `409 NOT_ELIGIBLE` (state or age), `409 CRITICAL_ANSWER`, `402 PAYMENT_FAILED` (once payments exist).
- **Server duties:** calculate the price itself (never accept one from the browser); record consent with time and document version; create the patient account (`Q9`); create the case in the care platform (`Q1`).
- Make it safe to retry (for example an `Idempotency-Key` header).

---

## File upload

### FILE-01 — Upload a file
`POST /files` · `multipart/form-data` · Intake ID and lab uploads (Public, limited); portal documents and message attachments (Member)

Fields: `file` (binary), `purpose`.

| `purpose` | Allowed types | Max | Source |
|---|---|---|---|
| `intake-id` | JPEG, PNG, PDF | 10 MB | intake identity step |
| `intake-lab` | PDF, any image | 10 MB | intake question `lab-results` |
| `document-request` | any video, any image | 50 MB | portal Documents |
| `message-attachment` | any image, PDF | **none in UI**, propose 10 MB; up to 3 per message | portal messages |

Response `201`:
```json
{ "data": { "id": "file_456", "name": "license-front.jpg", "sizeBytes": 1800000, "mimeType": "image/jpeg", "scanStatus": "pending" } }
```
- **Errors:** `413 FILE_TOO_LARGE`, `415 UNSUPPORTED_TYPE`.
- Check the real content type, scan for malware, store encrypted and privately.
- Anonymous uploads need rate limits, an expiry, and a token that ties the file to the same intake.
- For large files a signed direct-to-storage upload is a good alternative.
- **The frontend discards the chosen file today** (only name and size are kept). It must be changed before uploads work.

---

## Profile and subscription

### ME-01 — Profile
`GET /me/profile` · Dashboard greeting, sidebar name, Account

```json
{ "data": {
  "id": "pt_sample_001", "firstName": "Sample", "lastName": "Patient",
  "email": "sample.patient@example.com", "phone": "(305) 555-0148",
  "dateOfBirth": "1986-04-12", "gender": "Female",
  "address": { "line1": "1200 Sample Oak Ave", "line2": "Apt 4B", "city": "Miami", "state": "FL", "zip": "33131" },
  "optIns": { "email": true, "sms": false }
} }
```

### ME-02 — Update profile
`PATCH /me/profile` · Account → Profile → "Save changes"

```json
{ "firstName": "Sample", "lastName": "Patient", "email": "sample.patient@example.com",
  "address": { "line1": "1200 Sample Oak Ave", "line2": "Apt 4B", "city": "Miami", "zip": "33131" } }
```
Response `200`: profile as in ME-01.
- **Validation:** names, `line1`, `city` required; email and ZIP patterns.
- `dateOfBirth` and `state` are **read-only** (UI: contact support to correct). Reject them.
- **Errors:** `409 EMAIL_IN_USE`.
- Changing the email changes the login; verify the new address first (proposed).

### ME-03 — Notification preferences
`PATCH /me/preferences` · Account → Notifications (three switches, no save button)

```json
{ "email": true, "sms": false, "reminders": true }
```
Response `200`: the same three values.
- `email` and `sms` are `PatientProfile.optIns`. `reminders` exists only in the Account screen and defaults to `true`.

### ME-04 — Subscription
`GET /me/subscription` · Account → Subscription

```json
{ "data": { "planName": "Compounded Semaglutide — 6-Month Plan", "monthlyPrice": 135, "renewsOn": "2027-06-17", "status": "active" } }
```
`status`: `active`, `paused`, `cancelled`. Return `{ "data": null }` when there is none (`Q21`).

### ME-05 — Request a pause
`POST /me/subscription/pause` · Account → "Pause plan" dialog

```json
{ "months": 1 }
```
```json
{ "data": { "requestId": "req_01", "type": "pause", "status": "requested" } }
```
- **Validation:** `months` is 1, 2 or 3. **Errors:** `409 NOT_ACTIVE`.
- The UI calls this a *request*. Whether it applies at once is unknown (`Q7`).

### ME-06 — Request cancellation
`POST /me/subscription/cancel` · Account → "Cancel plan" dialog

```json
{ "reason": "Moving abroad" }
```
```json
{ "data": { "requestId": "req_02", "type": "cancel", "status": "requested" } }
```
- **Validation:** `reason` at least 5 characters. **Errors:** `409 ALREADY_CANCELLED`.
- The dialog says the provider will be notified and shipments already sent to the pharmacy cannot be cancelled.

---

## Care: case, prescription, orders, refills

Types: `src/lib/types/portal.ts`. Likely sourced from the care platform (`Q1`).

### CARE-01 — Active case
`GET /me/case` · Dashboard, Case status, message header

```json
{ "data": {
  "id": "CRX-4021",
  "productName": "Compounded Semaglutide",
  "status": "waiting",
  "onHold": true,
  "holdReason": "Waiting for your driver's license photo. Upload it to continue your review.",
  "clinician": { "name": "Your clinician", "suffix": "MD", "online": true },
  "history": [
    { "status": "waiting", "at": "2026-12-18T14:10:00Z", "note": "Provider requested a clearer photo of your driver's license." },
    { "status": "created", "at": "2026-12-17T23:12:00Z", "note": "Intake answers and offering submitted." }
  ],
  "tasks": [
    { "id": "license", "title": "Upload driver's license", "description": "Requested by your provider to verify your identity.",
      "kind": "upload", "action": { "label": "Upload", "href": "/portal/documents" } }
  ]
} }
```
- `status`: `created`, `assigned`, `waiting`, `support`, `approved`, `processing`, `completed`, `cancelled`.
- `history` is **newest first**; the first entry is drawn as current.
- `clinician` may be `null`. `tasks[].kind`: `upload` or `video`. `action.href` must be a portal route.
- Return `{ "data": null }` when there is no case (`Q21`).
- There is no video link field. One is needed for the "Join video visit" button (proposed: `videoVisitUrl`, needs a frontend change).

### CARE-02 — Active prescription
`GET /me/prescription` · Prescription & orders, refill form

```json
{ "data": { "id": "rx_001", "name": "Compounded Semaglutide 2.5 mg/mL", "pharmacy": "Partner pharmacy (to be confirmed)",
  "directions": "Inject 0.25 mg subcutaneously once weekly for 4 weeks…", "quantity": "1 vial",
  "daysSupply": "28 days", "refillsRemaining": 5, "image": "/images/cat-weight.jpg" } }
```
Return `{ "data": null }` when there is none.

### CARE-03 — Orders
`GET /me/orders` · Dashboard "Next order", Prescription & orders

```json
{ "data": [
  { "id": "ord_88412", "number": "ORD-88412", "sequence": "1 of 6", "productName": "Compounded Semaglutide",
    "status": "shipped", "trackingNumber": "1Z999AA10123456784" },
  { "id": "ord_88413", "number": "ORD-88413", "sequence": "2 of 6", "productName": "Compounded Semaglutide",
    "status": "scheduled", "scheduledFor": "2026-12-28" }
] }
```
- `status`: `upcoming`, `scheduled`, `received`, `in-fulfillment`, `shipped`, `delivered`, `cancelled`.
- The dashboard shows the **first** order with status `scheduled` or `upcoming`, so sort by shipment sequence.

### CARE-04 — Request a refill
`POST /me/refill-requests` · `/portal/renewal`

```json
{ "prescriptionId": "rx_001", "weight": 188, "sideEffects": "mild",
  "sideEffectDetails": "Mild nausea on the first day", "adherence": "all", "notes": "", "confirm": true }
```
Response `201`:
```json
{ "data": { "id": "rf_01", "status": "requested" } }
```
- **Validation:** `weight` 70–700; `sideEffects` `none`, `mild`, `significant`; `sideEffectDetails` at least 10 characters unless `none`; `adherence` `all`, `most`, `few`; `confirm` must be `true`; `notes` optional.
- **Errors:** `409 REFILL_NOT_ALLOWED` (rules unknown, `Q27`).
- `significant` side effects should alert clinical staff (proposed).
- The form does not send `prescriptionId` today; the frontend must add it.

---

## Documents

### DOC-01 — Documents and open requests
`GET /me/documents` · Documents, Labs

```json
{ "data": {
  "documents": [
    { "id": "d4", "name": "lab-panel-sep2026.pdf", "type": "Lab results",
      "status": { "label": "Processed", "tone": "neutral" }, "action": "Download" }
  ],
  "requests": [
    { "id": "intro-video", "title": "Intro video requested",
      "description": "Upload a short 15-second video showing your face and saying your full name and date of birth." }
  ]
} }
```
- `status.tone`: `success`, `info`, `neutral`. `action`: `View` or `Download`.
- The Labs page filters on `type === "Lab results"` exactly. Keep that string, or agree a type code and change the frontend.
- Types in the sample data: `Driver's license`, `Clinician letter`, `Medical necessity`, `Lab results`.

### DOC-02 — Answer a document request
`POST /me/document-requests/{id}/submissions` · Documents upload tile (after FILE-01)

```json
{ "fileId": "file_789" }
```
```json
{ "data": { "documentId": "d5", "requestStatus": "submitted" } }
```
- **Errors:** `404`, `409 ALREADY_SUBMITTED`, `415`.
- The frontend accepts video or image up to 50 MB for **every** request. Per-request rules (proposed: `accept`, `maxMb`) need a frontend change (`Q24`).

### DOC-03 — Open or download a document
`GET /me/documents/{id}/download` · Documents table "View" / "Download" (disabled today)

```json
{ "data": { "url": "https://storage.example/signed/…", "expiresInSeconds": 300 } }
```
Check ownership, keep links short-lived, and log access.

---

## Messaging

Types: `MessageThread`, `Message`, `Attachment`. Frontend: `src/components/portal/MessagesInbox.tsx`.

### MSG-01 — Threads
`GET /me/threads` · Support tab (Clinician, Support, Archived inboxes)

```json
{ "data": [
  { "id": "thread-clinician-1", "inbox": "clinician", "subject": "Your intake & ID photo", "unread": 1, "archived": false,
    "messages": [
      { "id": "m3", "author": "patient", "authorName": "Sample Patient", "body": "Just uploaded it now, thank you!",
        "sentAt": "2026-12-18T14:18:00Z", "receipt": "read",
        "attachments": [ { "name": "license-front.jpg", "size": "1.8 MB", "kind": "image" } ] }
    ] }
] }
```
- `inbox`: `clinician` or `support`. `author`: `patient`, `clinician`, `support`, `system`. `receipt`: `sent` or `read`. `kind`: `pdf` or `image`.
- `size` is display text. `messages` are **oldest first**.
- The UI expects all messages inside each thread. For long histories add `GET /me/threads/{id}/messages` and change the frontend.

### MSG-02 — Start a support conversation
`POST /me/threads` · Support inbox → "New conversation"

```json
{ "inbox": "support", "body": "Can I change my shipping address?", "fileIds": [] }
```
Response `201`: the new thread as in MSG-01.
- **Validation:** `inbox` must be `support` (patients cannot start clinician threads in this UI); `body` or `fileIds` required.
- The UI opens an empty thread titled "New conversation" first. Create it on the server with the first message.

### MSG-03 — Send a message
`POST /me/threads/{id}/messages` · Composer

```json
{ "body": "Thank you, that helps.", "fileIds": ["file_321"] }
```
Response `201`: the created `Message`.
- **Validation:** `body` trimmed, at most 2000 characters; `body` or at least one file; at most 3 files.
- **Errors:** `409 THREAD_ARCHIVED` (read-only).

### MSG-04 — Mark a thread read
`POST /me/threads/{id}/read` · Selecting a thread. Body: none. Response `204`.

### MSG-05 — Unread count
`GET /me/unread-count` · Badge on the Support tab, dashboard card

```json
{ "data": { "count": 2 } }
```
Archived threads are not counted.

### MSG-06 — Delete a message
`DELETE /me/messages/{id}` · "Delete" link

Response `204`.
- **Errors:** `403 NOT_YOUR_MESSAGE`, `409 DELETE_WINDOW_EXPIRED`.
- The composer says messages can be deleted only within 15 minutes. Today "Delete" appears only on unsent preview messages, with no time check (`Q23`). A deleted medical message should probably be hidden, not erased.

---

## Admin

All require an admin session, which **does not exist yet** (`Q11`). Admins read clinical data but **cannot** approve, decline or change prescriptions; do not build write endpoints for clinical decisions. Log every access to patient records.

### ADM-01 — Patients
`GET /admin/patients` · `/admin/patients`

Query: `q` (name or email), `status` (`active`, `at-risk`, `inactive`), `idStatus` (`verified`, `pending`), `page`, `pageSize`.

```json
{ "data": [
  { "id": "pt_sample_001", "name": "Sample Patient", "email": "sample.patient@example.com", "phone": "(305) 555-0148",
    "state": "FL", "status": "active", "idVerification": { "status": "verified", "score": 98 }, "casesLabel": "1 active" }
], "meta": { "page": 1, "pageSize": 25, "total": 1 } }
```
The frontend filters in the browser and has no paging controls; both need changes.

### ADM-02 — Patient detail
`GET /admin/patients/{id}` · `/admin/patients/[id]`

```json
{ "data": {
  "id": "pt_sample_001", "name": "Sample Patient", "email": "sample.patient@example.com", "phone": "(305) 555-0148",
  "state": "FL", "status": "active", "idVerification": { "status": "verified", "score": 98 }, "casesLabel": "1 active",
  "dateOfBirth": "1986-04-12", "gender": "Female (2)",
  "address": "1200 Sample Oak Ave, Apt 4B, Miami, FL 33131",
  "vitals": "5'7\" (170 cm) · 190 lbs (86.2 kg) · BP 124/78",
  "optIns": "Email ON · SMS OFF",
  "medications": "Lisinopril 10 mg daily", "conditions": "Mild hypertension", "allergies": "Penicillin",
  "caseIds": ["CRX-4021"]
} }
```
- `address`, `vitals`, `optIns`, `casesLabel` are ready-made display strings. Either send them like this, or send structured data and build the strings in `src/lib/api/portal.ts`.
- **Never** collect or return a Social Security number.

### ADM-03 — Cases
`GET /admin/cases` · `/admin/cases`, menu count

Query: `status`, `state`, `tag`, `sync` (`async`, `live`), `page`, `pageSize`.

```json
{ "data": {
  "cases": [
    { "id": "CRX-4021", "patientId": "pt_sample_001", "patientName": "Sample Patient", "state": "FL",
      "clinician": "Clinician (placeholder)", "productName": "Compounded Semaglutide", "status": "waiting",
      "onHold": true, "sync": "async", "tag": "GLP-1", "updatedAt": "Dec 18" }
  ],
  "counts": [
    { "label": "All", "value": "all", "count": 24 },
    { "label": "Submitted", "value": "created", "count": 4 },
    { "label": "With a provider", "value": "assigned", "count": 7 },
    { "label": "Action needed", "value": "waiting", "count": 5 },
    { "label": "Support", "value": "support", "count": 2 },
    { "label": "Approved", "value": "approved", "count": 4 },
    { "label": "Processing", "value": "processing", "count": 2 }
  ]
}, "meta": { "page": 1, "pageSize": 25, "total": 24 } }
```
- `counts` are totals across all cases, not just the page. No tabs exist for `completed` or `cancelled`.
- `updatedAt` is display text today; prefer ISO 8601 and format it in the adapter.
- Filter drop-downs are built from the loaded rows; with paging they need a fixed list from the server.

### ADM-04 — Case detail
`GET /admin/cases/{id}` · `/admin/cases/[id]`

```json
{ "data": {
  "id": "CRX-4021", "patientId": "pt_sample_001", "patientName": "Sample Patient", "state": "FL",
  "clinician": "Clinician (placeholder)", "productName": "Compounded Semaglutide", "status": "waiting",
  "onHold": true, "sync": "async", "tag": "GLP-1", "updatedAt": "Dec 18",
  "criticalAnswers": [ { "question": "History of medullary thyroid carcinoma?", "answer": "Yes (family history) — flagged as critical for provider review." } ],
  "medications": "Lisinopril 10 mg daily",
  "clinicalNote": "Provider requested clarification on family thyroid history and a clearer ID photo.",
  "files": "license-front.jpg (ready · scanned)",
  "order": "#ORD-88412 · Pending approval",
  "history": "created (Dec 17) → assigned (Dec 17) → waiting (Dec 18)"
} }
```

### ADM-05 — Support conversations
`GET /admin/support/conversations` · `/admin/messages`, menu count. Query: `page`, `pageSize`.

```json
{ "data": [
  { "id": "conv-1", "patientName": "Sample Patient", "subject": "Shipping address update", "updatedLabel": "Unread", "unread": true,
    "messages": [ { "id": "c1", "author": "patient", "authorName": "Sample Patient",
      "body": "Hi Support, I moved last week…", "sentAt": "2026-12-20T13:05:00Z" } ] }
] }
```
These are the same records as patient threads with `inbox = "support"` (proposed). Clinician threads must not appear here.

### ADM-06 — Reply to a patient
`POST /admin/support/conversations/{id}/messages` · Reply box

```json
{ "body": "Thanks — we've received your new address." }
```
Response `201`: the created `Message` with `author: "support"`.
- **Validation:** `body` non-empty after trimming (propose 2000 maximum, as for patients).
- Notify the patient if the global and personal settings allow.

### ADM-07 — Mark a conversation read
`POST /admin/support/conversations/{id}/read` · Opening a conversation. Response `204`.

### ADM-08 — Read notification settings
`GET /admin/settings/notifications` · `/admin/notifications`

```json
{ "data": { "emailPatientOnMessage": true, "emailSupportOnInternal": true, "smsPatients": false } }
```

### ADM-09 — Save notification settings
`PUT /admin/settings/notifications` · "Save settings"

Request and response use the ADM-08 shape.
- **Validation:** three booleans, all required.
- These are global switches; a patient's own opt-ins still apply.

### ADM-10 — Read support emails
`GET /admin/settings/support-emails` · `/admin/support-emails`

```json
{ "data": { "customerSupport": "support@clinicsrx.com", "operationsSupport": "", "escalationSupport": "" } }
```

### ADM-11 — Save support emails
`PUT /admin/settings/support-emails` · "Save contact emails"

Request and response use the ADM-10 shape.
- **Validation:** `customerSupport` required and valid; the other two optional, valid if given.

---

## Not specified

These appear in the UI but cannot be designed yet. No endpoint is invented for them.

| Capability | What exists in the UI | Needs |
|---|---|---|
| Payments | Disabled card fields; order summary | `Q4`, `Q5`, `Q8`. Use the provider's hosted card fields so card numbers never reach our servers |
| Admin sign-in | Nothing | `Q11` |
| Video visits | Disabled "Join video visit" button | `Q19` |
| Lab test ordering | "Not available yet" card | `Q25` |
| Webhooks in (care platform, payments, pharmacy, calendar) | Nothing | `Q1`, `Q3` |
| Emails and SMS out | Text promising emails | `Q30` |

**No endpoint needed:** site search (built in the browser from catalog and content), BMI calculator, a dashboard summary (it uses ME-01, CARE-01, CARE-03 and MSG-05).
