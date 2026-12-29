# Feature inventory

Endpoint IDs (`CAT-01` …) are defined in [API_SPECIFICATION.md](API_SPECIFICATION.md); `Q` numbers in [OPEN_QUESTIONS.md](OPEN_QUESTIONS.md).

## Status labels

| Label | Meaning |
|---|---|
| **Complete** | Works fully in the browser. No backend needed to function. |
| **UI-only** | Screens and validation are built, but data is sample data or nothing is saved or sent. Needs backend. |
| **Partial** | Some parts are missing or disabled. Needs frontend work as well as backend. |
| **Placeholder** | Dummy content or a control that does nothing. |

"Auth" says what the finished product should require. Admin pages currently require **nothing**.

## Summary

| ID | Feature | Route | Auth | Status |
|---|---|---|---|---|
| F01 | Header, menus, footer | all public pages | No | Complete |
| F02 | Site search | header | No | Complete |
| F03 | Home and information pages | `/`, `/how-it-works`, `/why-us`, `/about` | No | Complete |
| F04 | Treatments and prices | `/treatments` | No | UI-only |
| F05 | Category page | `/treatments/[category]` | No | UI-only |
| F06 | State availability check | category page | No | UI-only |
| F07 | Treatment detail and plan selector | `/treatments/[category]/[product]` | No | UI-only |
| F08 | BMI calculator | `/bmi-calculator`, home | No | Complete |
| F09 | FAQ | `/faq` and page blocks | No | Complete (draft text) |
| F10 | Blog | `/blog`, `/blog/[slug]` | No | Placeholder |
| F11 | Legal pages | `/legal/[slug]` | No | Placeholder |
| F12 | Contact | `/contact` | No | UI-only |
| F13 | Book a free call | `/book-a-call` | No | UI-only |
| F14 | Intake: eligibility and goal | `/start` | No | UI-only |
| F15 | Intake: medical questions | `/start` | No | UI-only |
| F16 | Intake: health and contact details | `/start` | No | UI-only |
| F17 | Intake: identity upload | `/start` | No | Partial |
| F18 | Intake: plan, consent, checkout | `/start` | No | Partial (no payment) |
| F19 | Intake: video visit and confirmation | `/start` | No | Placeholder |
| F20 | Member sign-in, sign-out, route guard | `/portal/login` | — | Placeholder (demo) |
| F21 | Dashboard (Home) | `/portal` | Member | Partial |
| F22 | Case status | `/portal/case` | Member | Partial |
| F23 | Prescription and orders | `/portal/orders` | Member | UI-only |
| F24 | Refill check-in | `/portal/renewal` | Member | UI-only |
| F25 | Documents | `/portal/documents` | Member | Partial |
| F26 | Messaging (Support) | `/portal/messages` | Member | UI-only |
| F27 | Shop | `/portal/shop` | Member | UI-only |
| F28 | Labs | `/portal/labs` | Member | Partial |
| F29 | Profile | `/portal/account` | Member | UI-only |
| F30 | Notification preferences | `/portal/account` | Member | UI-only |
| F31 | Subscription pause and cancel | `/portal/account` | Member | UI-only |
| F32 | Patients list | `/admin/patients` | Admin | UI-only |
| F33 | Patient detail | `/admin/patients/[id]` | Admin | UI-only |
| F34 | Cases list | `/admin/cases` | Admin | UI-only |
| F35 | Case detail | `/admin/cases/[id]` | Admin | UI-only |
| F36 | Support inbox | `/admin/messages` | Admin | UI-only |
| F37 | Notification settings | `/admin/notifications` | Admin | UI-only |
| F38 | Support contact emails | `/admin/support-emails` | Admin | UI-only |

---

## Public website

### F01 — Header, menus and footer
- **Purpose:** navigation. **Code:** `components/site/SiteHeader.tsx`, `SiteFooter.tsx`, `lib/site.ts`
- **Interaction:** "Treatments" opens a five-column menu (hover, click or arrow key); mobile drawer; links to Start treatment and Member Login, which becomes **Patient Portal** when signed in. A phone number is deliberately **not** shown anywhere.
- **Data:** category names and images; menu links (hard-coded in `megaMenu`, `lib/mock/catalog.ts`); footer links (hard-coded).
- **Backend:** session check for the button (AUTH-03). Menu links must match catalog slugs.
- **Depends on:** F02, F20.

### F02 — Site search
- **Purpose:** find treatments, categories, pages, FAQs and articles. **Code:** `components/site/SearchBox.tsx`, `lib/search.ts`
- **Interaction:** type, arrow keys, Enter; shows "Popular" links when empty, and a "No results" state. Up to 8 results.
- **Data:** an index built on the server from catalog and content.
- **Backend:** no search endpoint needed. If catalog or content come from the API, the index must be built from those responses (CAT-01, CAT-03, CNT-01, CNT-02).

### F03 — Home and information pages
- **Purpose:** explain the service and lead to intake or booking. **Code:** `app/(site)/page.tsx`, `how-it-works`, `why-us`, `about`, `components/site/Sections.tsx`
- **Actions:** Start treatment, Book a free call, Email support, Message your doctor, open FAQs.
- **Data:** static text; categories and prices on the home page.
- **Backend:** only the catalog data (CAT-01, CAT-03). The message and status previews on these pages are illustrations, not data.

### F04 — Treatments and prices
- **Purpose:** compare all treatments by plan length. **Code:** `app/(site)/treatments/page.tsx`, `components/pricing/PricingCatalog.tsx`, `ProductCards.tsx`
- **Displays:** per group: product image, name, form, "From $X/mo", price per plan length, or "Confirmed after provider review", or "Not currently available". A "Demo pricing" label.
- **Actions:** open a treatment.
- **Backend:** CAT-01, CAT-03.

### F05 — Category page
- **Purpose:** one category's options. **Code:** `app/(site)/treatments/[category]/page.tsx`
- **Displays:** hero, state check (F06), treatment cards with a small plan selector, category FAQs.
- **Actions:** choose a plan → "Get started" (`/start?product=…&plan=…`); "Start assessment"; "View details"; "Ask our team" for unavailable ones.
- **Backend:** CAT-02, CAT-03, CAT-05, CNT-01. **Depends on:** F06, F14.

### F06 — State availability check
- **Purpose:** tell a visitor whether their state is served. **Code:** `components/site/StateAvailabilityCheck.tsx`
- **Interaction:** choose a state → available (with video-visit note) and "Start your intake" (`/start?state=XX`), or not available and "Book a free call".
- **Data:** states with `available`, `requiresVideoVisit`.
- **Backend:** CAT-05. The message names the category, but availability is per state only (`Q13`).

### F07 — Treatment detail and plan selector
- **Purpose:** describe one treatment and pick a plan. **Code:** `app/(site)/treatments/[category]/[product]/page.tsx`, `components/pricing/PlanSelector.tsx`, `ProductGallery.tsx`
- **Displays:** 3-image gallery, description, plans with "due today", what you get, how to take it, side effects, FAQs.
- **Actions:** select plan length → Get started.
- **Data:** full `Product`. The gallery reuses the product and category images; the API has no gallery field.
- **Backend:** CAT-04, CAT-02.

### F08 — BMI calculator
- **Code:** `components/site/BmiCalculator.tsx`
- **Interaction:** height (3–8 ft, 0–11 in) and weight (60–900 lb) → BMI and range. Nothing stored.
- **Backend:** none. (Intake accepts 70–700 lb; the difference is in the current code.)

### F09 — FAQ
- **Code:** `app/(site)/faq/page.tsx`, `components/ui/Accordion.tsx`; text in `lib/mock/content.ts`
- **Interaction:** accordion; `/faq#id` opens that answer.
- **Backend:** none, or CNT-01 (`Q33`). The answers need client approval.

### F10 — Blog
- **Code:** `app/(site)/blog/`, `components/site/BlogList.tsx`
- **Interaction:** category filter (in the browser), featured post, article with two "Keep reading" links.
- **Data:** four sample posts. No pagination.
- **Backend:** none, or CNT-02, CNT-03.

### F11 — Legal pages
- **Code:** `app/(site)/legal/[slug]/page.tsx`
- **Content:** title and summary only; the legal text is missing.
- **Backend:** none, or CNT-04. Intake consent links here (`Q34`).

### F12 — Contact
- **Code:** `app/(site)/contact/page.tsx`, `components/site/ContactForm.tsx`
- **Interaction:** three options (book a call, email, portal messages) and a form: name, email, topic, message, "no medical information" checkbox.
- **Result today:** "Message not sent — preview only".
- **Backend:** CON-01, delivery to the team (`Q29`).

### F13 — Book a free call
- **Code:** `app/(site)/book-a-call/page.tsx`, `components/booking/BookingFlow.tsx`
- **Interaction:** topic → calendar and time → details (video or phone) → review. Back, edit, start over.
- **Data:** topics, slots, states. **Displays:** slots in the visitor's time zone.
- **Result today:** "Not scheduled yet — preview only". Slots are generated locally.
- **Backend:** BKG-01, BKG-02, BKG-03, calendar and email (`Q28`).
- **Known limit:** the calendar only reaches the current and next month, so part of the 45-day window can be unreachable.

## Online intake (`/start`)

One page, client-side steps. Code: `components/intake/`. **Nothing is saved**: reloading or leaving loses all answers, and "Save & exit" says so.

Links can pre-fill: `?product=<slug>&plan=<months>&state=<code>&goal=<category>`.

Step order: eligibility → goal → questions → health → details → identity → plan → checkout → *(video, only in some states)* → submitted.

### F14 — Eligibility and goal
- **Fields:** state, date of birth; then one of five goals.
- **Outcomes:** unavailable state or under 18 → "not eligible" screen with an edit option.
- **Backend:** CAT-05, INT-01. **Depends on:** F06 (pre-fill).

### F15 — Medical questions
- **Interaction:** one question per screen; nine input types; `warn` answers show a notice; `stop` answers end the flow (the patient can go back and change the answer).
- **Data:** 10 sample questions (`lib/mock/intake.ts`).
- **Backend:** INT-02, FILE-01 (lab results). **Must** re-check critical answers on submit (`Q14`).

### F16 — Health and contact details
- **Fields:** height, weight, blood pressure (some goals), medications, conditions, allergies, pregnancy; name, email, sex at birth, phone, address, email and SMS opt-ins.
- **Displays:** estimated BMI.
- **Backend:** part of INT-03.

### F17 — Identity upload
- **Interaction:** drop or choose a licence/ID (JPG, PNG, PDF, 10 MB). Required to continue.
- **Gap:** only file name and size are kept; the file itself is discarded.
- **Backend:** FILE-01, identity check (`Q18`).

### F18 — Plan, consent and checkout
- **Interaction:** pick a treatment in the chosen goal and a plan length; order summary; two consent boxes; "Submit case for review".
- **Displays:** disabled card fields; "Total due today".
- **Backend:** CAT-03, INT-03, payments (`Q4`, `Q5`, `Q8`).

### F19 — Video visit and confirmation
- **Video step:** shown for states with `requiresVideoVisit`; the join button is disabled.
- **Final screen:** "Preview only — your case was not submitted", with a link to the demo portal.
- **Backend:** video provider (`Q19`); confirmation from the INT-03 response.

## Sign-in

### F20 — Member sign-in, sign-out and route guard
- **Code:** `components/portal/LoginForm.tsx`, `PortalGuard.tsx`, `PortalSidebar.tsx`, `lib/auth/demo-session.ts`
- **Interaction:** email → 6-digit code → portal. `?next=` returns to the requested portal page (portal paths only). Sign out returns to the home page. The logo and "Back to website" leave the portal while staying signed in.
- **Today:** **any 6 digits work**, no email is sent, and the session is a `localStorage` value. Every user sees the same sample patient.
- **Backend:** AUTH-01 to AUTH-04 (`Q9`, `Q10`, `Q30`).

## Patient portal

Navigation tabs: **Home, Treatment** (Case status, Prescription & orders, Documents), **Shop, Labs, Support, Account**. Desktop sidebar; top bar and tabs on phones. All portal pages have a loading skeleton and an error state with "Try again".

### F21 — Dashboard (Home)
- **Displays:** greeting, case badge and progress, action tasks, next order, unread messages, "Request a refill".
- **Actions:** open case, upload, join video, open messages, refill.
- **Backend:** ME-01, CARE-01, CARE-03, MSG-05.
- **Gaps:** the progress step is hard-coded; the order image is fixed; no "no case yet" state (`Q21`, `Q22`).

### F22 — Case status
- **Displays:** case number, status, hold alert, status history, assigned provider, video visit box.
- **Actions:** upload document, message clinician.
- **Backend:** CARE-01. **Gap:** video link button is disabled.

### F23 — Prescription and orders
- **Displays:** active prescription; each order with a five-step tracker and tracking number; "No orders yet" state.
- **Actions:** request a refill. Carrier tracking link is not built.
- **Backend:** CARE-02, CARE-03.

### F24 — Refill check-in
- **Fields:** weight, side effects (+ description), doses taken, notes, confirmation.
- **Result today:** "Refill request not sent"; significant side effects show an emergency warning.
- **Backend:** CARE-02, CARE-04 (`Q27`).

### F25 — Documents
- **Displays:** open requests with upload tiles; table of files (name, type, status, View/Download); empty state.
- **Actions:** choose a file. View and Download are disabled.
- **Backend:** DOC-01, DOC-02, DOC-03, FILE-01.
- **Gaps:** nothing submits the chosen file; no driver's-licence upload even though a task asks for one (`Q24`).

### F26 — Messaging (the "Support" tab)
- **Displays:** Clinician, Support and Archived inboxes with unread counts, thread list, conversation, receipts.
- **Actions:** open (marks read), write (2000 characters, Ctrl/Cmd+Enter), attach up to 3 images or PDFs, delete an unsent preview message, start a support conversation.
- **Today:** messages stay in the browser tab.
- **Backend:** MSG-01 to MSG-06, FILE-01 (`Q23`). No live updates exist; polling or push is a proposal.

### F27 — Shop
- **Displays:** available treatments by category with starting price.
- **Actions:** opens the public product page.
- **Backend:** CAT-01, CAT-03. Ordering goes through intake again (`Q26`).

### F28 — Labs
- **Displays:** "ordering not available yet" card; lab results (documents of type `Lab results`).
- **Actions:** ask the care team (opens messages).
- **Backend:** DOC-01; test ordering is undefined (`Q25`). Results have no open/download button.

### F29 — Profile
- **Fields:** first and last name, email, shipping address. Date of birth and state are read-only. Phone and sex are not shown.
- **Result today:** "Changes not saved".
- **Backend:** ME-01, ME-02.

### F30 — Notification preferences
- **Switches:** email updates, text messages, refill reminders. No save button; lost on reload.
- **Backend:** ME-03.

### F31 — Subscription
- **Displays:** plan name, monthly price, renewal date, status.
- **Actions:** pause (1–3 months) or cancel (reason required) in a dialog.
- **Result today:** "request not sent".
- **Backend:** ME-04, ME-05, ME-06 (`Q7`).

## Admin console

**No sign-in exists.** A banner states that admins view clinical decisions but cannot make them. Loading and error states exist.

### F32 — Patients list
- **Interaction:** search name or email; filter by status and ID verification; open a patient.
- **Backend:** ADM-01. Filtering is in the browser; no paging.

### F33 — Patient detail
- **Displays:** ID, profile, vitals, opt-ins, medications, conditions, allergies, linked cases. Read-only.
- **Backend:** ADM-02, ADM-04.

### F34 — Cases list
- **Interaction:** status tabs with counts; filters for state, tag and sync type; open a case.
- **Backend:** ADM-03.

### F35 — Case detail
- **Displays:** critical answers, medications, clinical note, files, order, clinician, history. Read-only.
- **Backend:** ADM-04. Files are listed as text only; there is no file viewer.

### F36 — Support inbox
- **Interaction:** pick a conversation (marks read), reply. No search, assignment, closing or new conversation.
- **Backend:** ADM-05, ADM-06, ADM-07. **Depends on:** F26.

### F37 — Notification settings
- **Switches:** email patient on new message; email support on internal messages; SMS to patients. "Internal messages" have no screen (`Q32`).
- **Result today:** "Not saved".
- **Backend:** ADM-08, ADM-09.

### F38 — Support contact emails
- **Fields:** customer support (required), physician support, urgent physician issues.
- **Result today:** "Not saved".
- **Backend:** ADM-10, ADM-11 (`Q31`).

## What the frontend does not have

No registration screen, password, admin or clinician login, notification centre, pagination, sorting controls, record deletion (other than a message), product or content management, coupon or referral features, or analytics. Do not build these unless the client asks.
