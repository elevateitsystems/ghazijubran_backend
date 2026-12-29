# Open questions for the client / project owner

These cannot be answered from the frontend. Each has a number (`Q1` …) that the other documents refer to.

**Blocking** = backend work in that area should not start until it is answered.

Where a question has a "Proposed default", that is a suggestion for keeping work moving, not a confirmed rule.

## A. External platform and architecture

| # | Question | Why it matters | Blocking |
|---|---|---|---|
| Q1 | The code comments and Figma annotations refer to an external care platform called **"MDI"** (`case_status`, `hold_status`, `is_sync`, `Offering.states[]`). What is it exactly (MD Integrations?), which data does it own, and where are its API docs and sandbox credentials? Does our backend call it on the frontend's behalf, or keep its own copy? | Decides which tables we own at all: cases, clinicians, prescriptions, orders, questionnaires, messages. | **Yes** |
| Q2 | Where do treatments and prices come from: MDI "offerings", our database, or a CMS? There is no admin screen for editing them. | Catalog design and admin scope. | **Yes** |
| Q3 | How do status changes reach us (webhooks or polling) from the care platform, pharmacy and carrier? | Case history, order status, notifications. | Yes |

## B. Payments and plans

| # | Question | Why it matters | Blocking |
|---|---|---|---|
| Q4 | Which payment provider? | Checkout has only disabled card fields. | **Yes** (checkout) |
| Q5 | **When is the patient charged, and how much?** The UI says both "*X* due today" and "Charged only if a provider approves treatment". Is it a card hold captured on approval? Upfront for the whole plan, or monthly? (`BILLING_MODE` in `src/lib/config/pricing.ts` is currently `"upfront"`.) | Payment flow, refunds, legal copy. | **Yes** |
| Q6 | Which plan lengths are sold, and what are the real prices? 1, 2, 3 and 6 months are enabled. NAD+ and Glutathione also have 12-month prices in the data, which are hidden. All 2-month prices are invented placeholders. | Catalog data. | Yes |
| Q7 | Do plans renew automatically? What are the refund, pause and cancellation rules? The site says "Cancel anytime, no fees", but the Cancellation Policy summary mentions "any applicable fees". The pause dialog offers 1–3 months. | Subscription endpoints. | Yes |
| Q8 | For "price after review" treatments, who sets the price, and how and when is it charged? Checkout currently shows **$0.00** due today. | Intake, payments. | Yes |

## C. Accounts and authentication

| # | Question | Why it matters | Blocking |
|---|---|---|---|
| Q9 | When is the patient account created? Intake never asks the user to register, and login says "the email address you used at checkout". **Proposed default:** create it when the intake is submitted. Can someone without a submitted intake sign in? | Auth and intake. | **Yes** |
| Q10 | One-time code rules: expiry, resend, attempt limit, session length, SMS as an option? The login screen has no "resend code" button. | Auth. **Proposed default:** 6 digits, 10-minute expiry, 5 attempts, 30-day session. | No |
| Q11 | How do **admins** sign in, and are there separate roles (for example support agent and full admin)? There is no admin login screen. Is MFA required? | Admin API cannot be exposed without this. | **Yes** (admin) |
| Q12 | Do clinicians work only inside the care platform, or do we need a clinician interface? None exists in this frontend. | Roles, messaging. | Yes |

## D. Eligibility and clinical rules

| # | Question | Why it matters | Blocking |
|---|---|---|---|
| Q13 | Which states are served, which need a live video visit, and does this differ per treatment? Demo data: Texas unavailable; AR, DE, NM, WV need video. The FAQ says services may be available in all 50 states. | Eligibility. | Yes |
| Q14 | Is there one questionnaire per category or per treatment, and where does it come from? Which answers warn and which stop online care? Today everyone gets the same 10 sample questions, including GLP-1 and goal-weight questions for hair loss. | Intake. | **Yes** (intake) |
| Q15 | Is 18+ the only age rule? (The 120 limit in the form is only a typo check.) | Eligibility. | No |
| Q16 | "Sex assigned at birth" offers female, male and *prefer not to say*. Does the care platform accept the third? The admin screen shows codes like `Female (2)`. | Field mapping. | Yes |
| Q17 | The pregnancy question is shown to everyone, whatever their sex. Intended? | Intake validation. | No |
| Q18 | Is identity verification manual or a third-party service? The admin screen shows a score (for example 98). | ID check integration. | Yes |
| Q19 | Which video visit provider is used, and who schedules the visit? | Video visit link. | Yes (those states) |

## E. Patient portal

| # | Question | Why it matters | Blocking |
|---|---|---|---|
| Q20 | Can a patient have more than one active case, prescription or subscription? The UI shows exactly one of each, yet the Shop says "Try another treatment". | Data model and API shape. | **Yes** |
| Q21 | What should a member with **no** case, prescription or subscription see? The screens have no such state. | Frontend must add it before real accounts work. | Yes |
| Q22 | How do case statuses map to the progress steps? The dashboard step is hard-coded. What do `support` and `cancelled` mean for the patient? | Dashboard, case page. | No |
| Q23 | Messaging rules: is the "delete within 15 minutes" rule real? Who archives a thread? Are attachment size limits needed (none exist in the UI)? Is "replies within 1 business day" a promise? Do clinician messages live in the care platform? | Messaging API. | Yes |
| Q24 | What document types can be requested, with which formats? The "Upload driver's license" task leads to a Documents page that only offers an intro-video upload. | Document requests. | Yes |
| Q25 | Is **lab test ordering** in scope? If so: which tests, prices and lab partner? The screen only says it is not available yet. | New module. | No |
| Q26 | Should an existing patient who picks another treatment in the Shop repeat the whole intake? Today they are sent to the public product page and asked for everything again. | Intake for members. | No |
| Q27 | When may a patient request a refill, and what does it create? | Refill endpoint. | Yes |

## F. Booking and contact

| # | Question | Why it matters | Blocking |
|---|---|---|---|
| Q28 | Which calendar/scheduling service? Real opening hours and team time zone? Call length (15 minutes now)? Rescheduling, cancelling, reminders? | Booking. | **Yes** (booking) |
| Q29 | Where should contact-form messages go (email, help desk, admin Support inbox)? What spam protection? | Contact endpoint. | No |

## G. Notifications

| # | Question | Why it matters | Blocking |
|---|---|---|---|
| Q30 | Which email and SMS providers? Which events send messages, and with what text? | Notifications, one-time codes. | **Yes** (email, for login) |
| Q31 | Should the public site show the support address set in the admin console? Today `support@clinicsrx.com` is hard-coded on the site. Is it the real address? | Settings. | No |

## H. Admin console

| # | Question | Why it matters | Blocking |
|---|---|---|---|
| Q32 | What makes a patient `active`, `at-risk` or `inactive`? What are case "tags"? Does admin need to edit anything beyond support replies and settings (patients, products, content)? | Admin API scope. | No |

## I. Content, compliance, operations

| # | Question | Why it matters | Blocking |
|---|---|---|---|
| Q33 | Should blog, FAQ and legal text stay in the code, or be served by a CMS or our API? | Whether content endpoints are needed. | No |
| Q34 | Compliance requirements for health data (HIPAA, data location, retention, audit log, vendor agreements)? Who approves the legal pages and clinical wording? | Hosting, logging, vendors. | **Yes** |
| Q35 | Where will frontend and backend be hosted, on which domains? (`https://clinicsrx.com` is in the site config.) | Cookies, CORS, deployment. | Yes |
| Q36 | Which pharmacy and shipping carrier integrations are needed? Tracking links are not built. | Orders. | No |
