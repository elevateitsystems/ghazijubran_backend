# ClinicsRx — backend documentation

Everything a backend developer needs to build the backend for the existing ClinicsRx frontend. Written from the source code as of 26 December 2026.

## Know these five things first

1. **There is no backend yet.** Every screen runs on sample data, and no form sends anything.
2. **Sign-in is a demo** (any 6 digits work), and **the admin console has no sign-in at all.** Do not connect real data before both are fixed.
3. **An external care platform ("MDI") is mentioned but undefined.** It decides much of the design. Settle `Q1` first.
4. **The API and database here are proposals.** Field names and validation rules are from the code; endpoints and tables are not.
5. **The frontend also needs work** to connect: for example, chosen files are currently discarded. See the integration guide, section 12.

## Documents, in reading order

| # | File | Contents |
|---|---|---|
| 1 | [PROJECT_OVERVIEW.md](PROJECT_OVERVIEW.md) | Purpose, architecture, routes, client requirements |
| 2 | [FEATURES.md](FEATURES.md) | All 38 features with status, data and actions |
| 3 | [USER_ROLES_AND_PERMISSIONS.md](USER_ROLES_AND_PERMISSIONS.md) | Who can do what |
| 4 | [USER_FLOWS.md](USER_FLOWS.md) | Journeys step by step |
| 5 | [OPEN_QUESTIONS.md](OPEN_QUESTIONS.md) | **Send this to the client** |
| 6 | [DATABASE_DESIGN.md](DATABASE_DESIGN.md) | Entities, fields, relationships |
| 7 | [API_SPECIFICATION.md](API_SPECIFICATION.md) | 51 endpoints with examples, validation, errors |
| 8 | [FRONTEND_BACKEND_INTEGRATION.md](FRONTEND_BACKEND_INTEGRATION.md) | How to connect the two |
| 9 | [BACKEND_DEVELOPMENT_ROADMAP.md](BACKEND_DEVELOPMENT_ROADMAP.md) | Phases and "done when" checks |
| 10 | [IMPLEMENTATION_NOTES.md](IMPLEMENTATION_NOTES.md) | What was built, decisions made, what is still open |

## How to read them

- `Q5`: a question in the open questions list.
- `F12`: a feature in the feature list.
- `CAT-01`, `ME-02` …: an endpoint in the API specification.
- **†** in the database design: proposed, not visible in the frontend.
- "Proposed" anywhere: a suggestion that can be changed.

## Keeping them current

When the frontend or a decision changes, update the API specification and database design first, then the documents that refer to them.
