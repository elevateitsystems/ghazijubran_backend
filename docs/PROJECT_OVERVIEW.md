# Project overview

## What it is

**ClinicsRx** is a U.S. telehealth website. Visitors compare treatments, check eligibility, answer health questions and choose a plan. A licensed provider then decides whether to prescribe, and a pharmacy ships the medication. Patients follow their case in a portal. Staff use an admin console.

Treatment categories: weight management, anti-aging care (hair and skin), sexual health, peptides, hormone therapy.

The service states that it is not for emergencies, that it does not provide medical care itself, and that compounded medications are not FDA-approved.

## Current state

**The frontend is built; there is no backend.** No API is called, nothing is saved or sent, and no payment is taken. Data is sample data, and sign-in is a demo. After a form is filled in, the screen says clearly that nothing was sent or saved.

## Technology

| Item | Value |
|---|---|
| Framework | Next.js 16.5.3 (App Router), `cacheComponents` and `partialPrefetching` on |
| Language | TypeScript, React 19.3.1 |
| Styling | Tailwind CSS 4 |
| State | Component state only; no state library |
| Run | `npm install`, `npm run dev`, `npm run build`, `npm run lint` |
| Tests | none |

The `README.md` in the project root is still the default Next.js text.

## Structure

```
src/
  app/
    (site)/        public website (shared header and footer)
    start/         online intake
    portal/login/  sign-in
    portal/(app)/  patient portal
    admin/         admin console
  components/      UI by area: site, pricing, booking, intake, portal, admin, ui
  lib/
    types/         data shapes the UI expects   ← your contract
    api/           data access functions        ← where the backend plugs in
    mock/          sample data
    config/        plan lengths and billing mode
    auth/          demo session (to be replaced)
```

## Routes

| Area | Routes |
|---|---|
| Public | `/`, `/treatments`, `/treatments/[category]`, `/treatments/[category]/[product]`, `/how-it-works`, `/why-us`, `/about`, `/faq`, `/blog`, `/blog/[slug]`, `/bmi-calculator`, `/contact`, `/book-a-call`, `/legal/[slug]` |
| Intake | `/start` |
| Portal | `/portal/login`, `/portal`, `/portal/case`, `/portal/orders`, `/portal/renewal`, `/portal/documents`, `/portal/messages`, `/portal/shop`, `/portal/labs`, `/portal/account` |
| Admin | `/admin` (goes to patients), `/admin/patients`, `/admin/patients/[id]`, `/admin/cases`, `/admin/cases/[id]`, `/admin/messages`, `/admin/notifications`, `/admin/support-emails` |

## Architecture today and proposed

```mermaid
flowchart LR
  subgraph Today
    M[(Sample data)] --> N1[Next.js frontend]
  end
  subgraph Proposed
    B[Browser] --> N2[Next.js frontend] --> API[Our backend] --> DB[(Database)]
    API --> CP[Care platform - MDI]
    API --> P[Payments]
    API --> E[Email / SMS]
    API --> C[Calendar]
    API --> S[(File storage)]
  end
```

The external services are not confirmed; see [OPEN_QUESTIONS.md](OPEN_QUESTIONS.md).

## Feature summary

| Group | Features | State |
|---|---|---|
| Public content | navigation, search, information pages, FAQ, BMI | complete in the browser |
| Catalog | treatments, prices, state check | built on sample data |
| Placeholder content | blog, legal pages | needs real content |
| Lead capture | contact form, call booking | validated, nothing sent |
| Intake | eligibility → questions → details → ID → plan → consent | validated, nothing sent |
| Portal | dashboard, case, orders, refill, documents, messages, shop, labs, account | sample data, nothing saved |
| Admin | patients, cases, support inbox, settings | sample data, **no sign-in** |

Full list with statuses: [FEATURES.md](FEATURES.md).

## Client requirements already built in

These come from the client and are followed by the current frontend. Keep them.

1. **No public business phone number** and no call-us buttons. Contact is by booking, email or portal messaging.
2. A **Book a Free Call** action on Contact and About, using one booking flow.
3. A **Message your doctor** entry point and messaging in the portal.
4. Plan lengths of **1, 2, 3 or 6 months**, configurable; current prices are not final.
5. Blog, Contact and About links in the footer.
6. Intake never asks for a Social Security number.
7. Portal tabs: Home, Treatment, Shop, Labs, Support, Account.
