# Frontend–backend integration guide

For both developers. Paths are relative to `src/` unless stated.

## 1. How data flows today

```
lib/mock/*  →  lib/api/{catalog,portal}.ts  →  Server Components (pages, layouts)
                                              →  Client Components (as props)
                                              →  forms change local state only
```

- No `fetch` calls, route handlers, server actions, middleware or environment variables exist.
- The only browser storage is `localStorage["clinicsrx.demo-session"]`.
- Some files import mock data directly, **bypassing** `lib/api` (see section 3).

**Stack:** Next.js 16.5 (App Router, `cacheComponents` and `partialPrefetching` on), React 19.3, TypeScript, Tailwind 4. This Next version differs from older ones; its documentation ships in `node_modules/next/dist/docs/`, and the project's `AGENTS.md` asks you to read it before writing code.

## 2. Where reads plug in

Replace function bodies; keep the return types.

| Function | Endpoint | Used by |
|---|---|---|
| `getCategories`, `getCategory` | CAT-01, CAT-02 | site layout, home, treatments, intake, Shop |
| `getProducts`, `getProduct`, `getProductsBySlugs` | CAT-03, CAT-04 | catalog pages, intake, Shop |
| `getStateAvailability` | CAT-05 | category, booking, intake |
| `getCurrentPatient` | ME-01 | portal layout, dashboard, account |
| `getSubscription` | ME-04 | account |
| `getActiveCase` | CARE-01 | dashboard, case, messages |
| `getPrescription` | CARE-02 | orders, refill |
| `getOrders` | CARE-03 | dashboard, orders |
| `getDocuments` | DOC-01 | documents, labs |
| `getMessageThreads` | MSG-01 | messages |
| `getUnreadMessageCount` | MSG-05 | portal layout, dashboard |
| `getAdminPatients`, `getAdminPatient` | ADM-01, ADM-02 | admin |
| `getAdminCases`, `getAdminCase` | ADM-03, ADM-04 | admin |
| `getSupportConversations` | ADM-05 | admin layout, inbox |
| `getNotificationSettings` | ADM-08 | admin |
| `getSupportEmails` | ADM-10 | admin |

The functions return the object itself, so unwrap `data` inside them. Admin types use ready-made strings (`vitals`, `history`, `updatedAt` …); build them here if the API returns structured data.

## 3. Direct mock imports to move

| File | Imports | Move to |
|---|---|---|
| `lib/search.ts` | categories, products, posts, FAQs | accept them as arguments, from the API |
| `app/(site)/layout.tsx` | `megaMenu` | build from the catalog, or keep as fixed config |
| `app/start/page.tsx` | `sampleQuestionnaire`, `goalDescriptions` | INT-02 (needs the goal, so fetch from the wizard) |
| `components/booking/BookingFlow.tsx`, `app/(site)/book-a-call/page.tsx` | `generateDemoSlots`, `bookingTopics` | BKG-02, BKG-01 |
| `app/(site)/…` pages for FAQ, blog, legal | `lib/mock/content` | CNT-* or keep in code (`Q33`) |
| `app/portal/(app)/messages/page.tsx` | `CLINICIAN_PLACEHOLDER` | keep as a fallback constant |

## 4. Recommended connection setup (proposed)

**One origin for the browser.** Forward API calls through Next.js, so the session cookie is first-party and CORS is not needed:

```ts
// next.config.ts
async rewrites() {
  return [{ source: "/api/v1/:path*", destination: `${process.env.API_BASE_URL}/api/v1/:path*` }];
}
```

- **Server Components** call `API_BASE_URL` directly and pass on the incoming cookie.
- **Client Components** call `/api/v1/…`.

### Environment variables (none exist yet)

| Name | Where | Purpose |
|---|---|---|
| `API_BASE_URL` | server only | backend address |
| `NEXT_PUBLIC_API_BASE_URL` | browser | **only** if the browser calls the backend directly |

Secrets (care platform, payment, email keys) belong in the **backend** only. Anything starting `NEXT_PUBLIC_` is visible to everyone.

### CORS

Not needed with the rewrite. If the browser calls another origin: allow exactly the site's origins (no `*`), allow credentials, allow `GET, POST, PATCH, PUT, DELETE`, allow `Content-Type`, the CSRF header and `Idempotency-Key`, and set the cookie domain so both sides share it (`Q35`).

## 5. Next.js 16 rules that affect this work

Because `cacheComponents` is on:

1. **Public data** (catalog, content): put `"use cache"` with `cacheLife` / `cacheTag` in the data function, and revalidate by tag when data changes. An uncached fetch outside `<Suspense>` fails the build.
2. **Per-user data:** reading cookies must happen inside a `<Suspense>` boundary. Never put patient data in a shared `"use cache"` scope.
3. **Portal and admin layouts** await data at the top today. Move those reads into small components wrapped in `<Suspense>`, and keep `{children}` rendered.
4. **`generateStaticParams`** must return at least one item. Catalog pages will need the API reachable at build time. Remove it from the two admin detail pages.
5. **Admin `generateMetadata`** puts the patient's name in the page title; use a static title once data is real.
6. **Redirecting signed-out users:** `proxy.ts` (the new name for middleware) can do a quick cookie check. It is not the security boundary; the backend is.
7. **Server Actions** accept 1 MB by default. Do not send file uploads through them.
8. **Remote images:** `next/image` needs `images.remotePatterns` for any image host used by the API.

Guides: `node_modules/next/dist/docs/app/guides/authentication-with-cache-components.md`, `data-security.md`, `backend-for-frontend.md`.

## 6. Authentication

Cookie session set by the backend (AUTH-02). No tokens in `localStorage`.

| File | Change |
|---|---|
| `lib/auth/demo-session.ts` | replace with a real session reader (AUTH-03, AUTH-04). Keep `safePortalPath`: it prevents open redirects |
| `components/portal/LoginForm.tsx` | `submitEmail` → AUTH-01; `submitCode` → AUTH-02; add loading, wrong-code and resend states; remove the demo notice |
| `components/portal/PortalGuard.tsx` | keep as a UX layer; handle `401` from any request by going to login |
| `components/portal/PortalSidebar.tsx` | `signOutDemo` → AUTH-04 |
| `components/site/SiteHeader.tsx` | `useDemoSession` → real session |
| `app/portal/(app)/layout.tsx` | member name from the session; remove the preview banner |
| `app/admin/layout.tsx` | add the admin check and a login page (does not exist) |

## 7. Forms and actions to connect

| Component | Handler | Endpoint |
|---|---|---|
| `site/ContactForm.tsx` | `onSubmit` | CON-01 |
| `booking/BookingFlow.tsx` | `submitDetails`, slot loading | BKG-02, BKG-03 |
| `intake/EligibilitySteps.tsx` | `submit` | INT-01 |
| `intake/IntakeWizard.tsx` | submit after checkout or video | INT-03 |
| `ui/FileDropzone.tsx` | file selection | FILE-01 |
| `app/portal/(app)/documents/page.tsx` | (no handler yet) | DOC-02, DOC-03 |
| `portal/MessagesInbox.tsx` | `submit`, `openThread`, `deleteMessage`, `startSupportConversation` | MSG-02, 03, 04, 06 |
| `portal/RenewalForm.tsx` | `submit` | CARE-04 |
| `portal/AccountSettings.tsx` | `ProfileForm`, `NotificationPrefs`, `SubscriptionCard.confirm` | ME-02, ME-03, ME-05, ME-06 |
| `admin/SupportInbox.tsx` | `reply`, `open` | ADM-06, ADM-07 |
| `admin/SettingsForms.tsx` | both forms | ADM-09, ADM-11 |

## 8. Loading, errors and empty states

**Already there**
- Skeletons: `loading.tsx` for portal and admin; `PageSkeleton` on dynamic public pages.
- Error screens with "Try again": `error.tsx` for portal and admin.
- Empty states: orders, documents, lab results, message lists, admin tables and inbox, blog filter.
- `Button` has a `loading` prop (unused so far).

**To add**
- Submitting, success and failure states for every form in section 7. The "preview only — not sent" messages must go.
- Show `error.fields` under inputs; show `error.message` in an `Alert`.
- `401` → login. `429` → ask to wait. Network failure → keep what the user typed.
- Empty states for **no case, no prescription, no subscription** (the pages will crash on `null` today) and for no tasks.
- An error screen for public pages (only portal and admin have one).

Disable the button while a request runs, to avoid double submits.

## 9. Pagination and filtering

No screen paginates today. Proposal: `?page=1&pageSize=25` (maximum 100), newest first unless stated, `meta.total` in the response. Filters are query parameters named as in the API specification.

Add paging first to admin patients, cases and conversations. Patient orders, documents and messages are small at launch. Once lists are paged, admin search and filters must move from the browser to the server.

## 10. File uploads

1. **Change the frontend first:** `FileDropzone` reports only `{ name, size }` and `MessagesInbox` keeps only attachment details. Both must keep the `File` object.
2. Upload with `multipart/form-data` (FILE-01), show progress, then send the returned `fileId` with the form.
3. Do not set the `Content-Type` header by hand for multipart.
4. Keep the browser checks, and repeat them on the server.
5. Download only through short-lived links (DOC-03).

## 11. Values to keep in step

| Value | Defined in | Note |
|---|---|---|
| Category slugs | `lib/types/catalog.ts`, `megaMenu`, `lib/site.ts`, `goalDescriptions` | adding a category needs code changes |
| Case and order statuses | `components/ui/Badge.tsx` | an unknown status breaks the badge |
| Order tracker positions | `app/portal/(app)/orders/page.tsx` | |
| Plan durations, billing mode | `lib/config/pricing.ts` | must match the backend's charge |
| Lab document type `"Lab results"` | `app/portal/(app)/labs/page.tsx` | exact string |
| Display time zone `America/New_York` | `lib/format.ts` | portal dates |

## 12. Frontend changes needed before go-live

- [ ] Real session and admin login (section 6).
- [ ] Move direct mock imports (section 3).
- [ ] Connect forms, with loading and error states (sections 7, 8).
- [ ] Keep and upload files; add a submit action on Documents.
- [ ] No-case, no-prescription, no-subscription states.
- [ ] Driver's-licence upload for the licence task.
- [ ] Dashboard progress step from the case status; order image from data.
- [ ] Refresh the unread badge after reading.
- [ ] Payment fields from the provider.
- [ ] Paging and server-side filtering in admin.
- [ ] Remove preview notices, the "Demo pricing" label (`SHOW_DEMO_PRICING_LABEL`) and sample data.
