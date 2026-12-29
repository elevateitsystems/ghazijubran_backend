# User roles and permissions

## Roles found in the frontend

| Role | Has screens? | Evidence |
|---|---|---|
| **Visitor** (not signed in) | Yes | Public site, booking, contact, intake |
| **Member** (patient) | Yes | `/portal/*`, demo sign-in |
| **Admin** | Yes, but no sign-in | `/admin/*` |
| **Clinician** (provider) | **No** | Appears as assigned provider and message author |
| **Support agent** | **No separate screens** | Message author `support`; the admin Support inbox replies as "ClinicsRx Support" |

Only the first three are roles in this application. Whether clinicians and support agents need their own accounts is `Q11` and `Q12`. The settings screen also names "support users" and a "physician support" email, which suggests more than one staff type, but nothing defines them.

## What is enforced today

| Area | Today | Required |
|---|---|---|
| Public pages | open | open |
| `/portal/*` | A **browser-only** check redirects signed-out users to login. The pages' HTML already contains the (sample) data | Server-side check on every request and every endpoint |
| `/admin/*` | **Nothing. Anyone with the URL can open it** | Admin authentication and role check |
| `noindex` | set on portal and admin | keep; it is not access control |

> **Do not connect real data** until both the portal and admin checks exist on the server.

## Page access

| Route | Visitor | Member | Admin |
|---|---|---|---|
| Public pages, `/book-a-call`, `/contact` | ✅ | ✅ | ✅ |
| `/start` (intake) | ✅ | ✅ (not pre-filled) | — |
| `/portal/login` | ✅ | redirected to portal | — |
| `/portal`, `/portal/case`, `/orders`, `/renewal`, `/documents`, `/messages`, `/shop`, `/labs`, `/account` | ❌ → login | ✅ own data | not defined |
| `/admin`, `/admin/patients`, `/patients/[id]`, `/cases`, `/cases/[id]`, `/messages`, `/notifications`, `/support-emails` | ❌ | ❌ | ✅ |

## Visitor

**Can:** browse treatments and prices, search, check state availability, use the BMI calculator, read FAQ, blog and legal pages, send a contact message, book a call, complete the intake and upload intake files.

**Cannot:** see any patient record or use the portal.

**Endpoints:** CAT-*, CNT-*, BKG-*, CON-01, INT-*, FILE-01 (intake purposes only), AUTH-01, AUTH-02.

## Member

**Can:**
- View own case, history, tasks, prescription, orders, documents, subscription and profile.
- Message the clinician (reply in existing threads) and support (reply or start a thread); delete own recent message.
- Upload requested documents and message attachments.
- Request a refill, a pause or a cancellation.
- Edit name, email, shipping address and notification preferences.

**Cannot:**
- Change date of birth or state (the UI says to contact support).
- Start a clinician thread, write in an archived thread, or see other patients.
- Change case status, prescription or price.

**Endpoints:** AUTH-03, AUTH-04, ME-*, CARE-*, DOC-*, MSG-*, FILE-01.

## Admin

**Can:**
- Search and view all patients, including medical summary.
- View all cases, critical answers and clinical notes (read-only).
- Read and answer support conversations.
- Change notification settings and support email addresses.

**Cannot (stated in the UI):** approve, decline or change prescriptions, or make any clinical decision.

**Not in the UI:** creating or editing patients, cases, orders, products or content; reading clinician–patient threads; managing staff accounts.

**Endpoints:** ADM-01 to ADM-11.

## Proposed permission rules

1. Every `/me/*` query filters by the signed-in patient's ID taken from the session, never from the request.
2. Another patient's record returns `404`, not `403`.
3. Admin endpoints require role `admin`; there is no clinical write endpoint.
4. File downloads check ownership and use short-lived links.
5. Log every admin read of patient data.
6. If support agents get their own role, limit them to the Support inbox and basic account data (`Q11`).
