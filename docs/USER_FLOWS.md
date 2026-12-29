# User flows

Each flow shows what the user does, what the frontend does now, and what the backend must do. Endpoint IDs are in [API_SPECIFICATION.md](API_SPECIFICATION.md).

## 1. Browse and choose a treatment

| Step | Frontend | Backend |
|---|---|---|
| 1 | Visitor opens home, `/treatments` or a category | CAT-01, CAT-03 |
| 2 | Optional search from the header | none (index built from catalog and content) |
| 3 | Optional state check on a category page | CAT-05 |
| 4 | Picks a treatment and plan length | CAT-04 |
| 5 | "Get started" opens `/start?product=…&plan=…` | — |

## 2. Online intake (there is no separate registration)

```mermaid
flowchart TD
    A[State + date of birth] -->|state unavailable or under 18| X[Not eligible]
    A --> B[Choose goal]
    B --> C[Medical questions, one per screen]
    C -->|answer marked stop| Y[Cannot continue online]
    C -->|answer marked warn| W[Notice] --> C
    C --> D[Health basics]
    D --> E[Contact and shipping details]
    E --> F[Upload photo ID]
    F --> G[Treatment and plan]
    G --> H[Consent and checkout]
    H -->|state needs video| V[Video visit]
    H --> S[Submitted]
    V --> S
```

| Step | Frontend now | Backend must |
|---|---|---|
| Eligibility | Checks age and state in the browser | INT-01 |
| Questions | 10 sample questions | INT-02 |
| Uploads | Validates type and size, discards the file | FILE-01 |
| Plan | Lists treatments for the goal | CAT-03 |
| Checkout | Two consents; card fields disabled | payment (`Q4`, `Q5`) |
| Submit | Shows "not submitted" | INT-03: re-validate everything, calculate price, record consent, create account and case, send confirmation |
| After submit | — | Patient signs in with the same email (flow 4) |

Answers live only in memory, so a reload restarts the flow. Saving drafts would be new work.

## 3. Book a free call

1. Choose a topic.
2. Choose a weekday and time → **BKG-02** for the day.
3. Enter name, email, video or phone, optional state and notes, consent.
4. Review.
5. **Now:** "Not scheduled". **Later:** **BKG-03** creates the event, emails an invite; on `409` the user picks another time.

**Contact form:** fill in → validate → **CON-01** → show "received" (today: "not sent").

## 4. Sign in and sign out

```mermaid
sequenceDiagram
    participant U as Patient
    participant F as Frontend
    participant B as Backend
    U->>F: enter email
    F->>B: AUTH-01
    B-->>U: email with 6-digit code
    U->>F: enter code
    F->>B: AUTH-02
    B-->>F: session cookie
    F->>F: go to ?next= or /portal
    U->>F: Sign out
    F->>B: AUTH-04
    F->>F: go to home page
```

- A signed-out visitor opening a portal page is sent to `/portal/login?next=<page>`.
- Today the frontend skips both emails and server: it stores `{ email, signedInAt }` in `localStorage`.
- An expired session should lead back to login (new work).

## 5. Check the case and do what is asked

1. Home shows status, tasks, next order, unread messages — **ME-01, CARE-01, CARE-03, MSG-05**.
2. Treatment → Case status shows history and provider — **CARE-01**.
3. A task "Upload" opens Documents. A task "Join video visit" opens the video box.
4. Status changes come from the care platform (`Q3`); the backend appends to the history and may notify the patient.

## 6. Upload a requested document

1. Documents lists open requests — **DOC-01**.
2. Patient picks a file; the browser checks type and size.
3. **Later:** **FILE-01**, then **DOC-02**; the request disappears and the file appears in the list.
4. Open or download a file — **DOC-03** (button disabled today).

## 7. Messaging, patient and staff

| Patient | Staff (admin Support inbox) |
|---|---|
| Opens Support tab — MSG-01 | Opens `/admin/messages` — ADM-05 |
| Selects a thread — MSG-04 | Selects a conversation — ADM-07 |
| Sends or attaches — FILE-01, MSG-03 | Replies — ADM-06 |
| New support conversation — MSG-02 | Sees it in the list |
| Deletes own recent message — MSG-06 | — |

Clinician threads are answered outside this application (`Q12`). The backend emails the patient about a reply if both the global setting and the patient's opt-in allow it.

## 8. Orders and refill

1. Prescription & orders shows the prescription and every shipment — **CARE-02, CARE-03**.
2. "Request a refill" → check-in form.
3. **Later:** **CARE-04**; a provider reviews; the next order is created or released (`Q27`).

## 9. Manage account

| Action | Frontend | Backend |
|---|---|---|
| Edit profile | Validates, says "not saved" | ME-02 |
| Toggle a preference | Changes the switch only | ME-03 |
| Pause plan | Dialog, 1–3 months | ME-05 |
| Cancel plan | Dialog, reason required | ME-06, notify provider, stop future shipments |

## 10. Admin reviews patients and cases (read-only)

1. Patients: search and filter — **ADM-01**; open one — **ADM-02**.
2. Cases: tabs and filters — **ADM-03**; open one — **ADM-04**.
3. No approve, decline or edit action exists.

## 11. Admin changes settings

1. Toggle notification switches → "Save settings" — **ADM-09**.
2. Edit support emails → "Save contact emails" — **ADM-11**.

## Create, update, delete and search, at a glance

| Record | Create | Update | Delete |
|---|---|---|---|
| Intake / case | visitor (intake) | care platform only | never from this UI |
| Booking, contact message | visitor | — | — |
| Profile, preferences | — | member | — |
| Message | member, admin (support) | — | member, own and recent |
| Refill, pause, cancel request | member | — | — |
| Document | member (on request), provider | — | — |
| Settings | — | admin | — |

**Search and filters:** site search (all public content), blog category, admin patient search and filters, admin case filters. All run in the browser today.
