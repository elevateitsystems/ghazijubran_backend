# Database design

> **This is a proposed schema.** The frontend has no database. Fields come from its TypeScript types and forms; anything marked **†** is a design proposal that the frontend does not show.

## Read this first: who owns the data?

The code refers to an external care platform ("MDI"). Until `Q1` is answered we do not know which of these tables we create and which are only references to records held elsewhere.

| Group | Entities | Likely owner |
|---|---|---|
| Accounts | User, PatientProfile, Session†, OtpCode† | Our backend |
| Catalog | Category, ProductGroup, Product, PlanPrice, State | Ours **or** the platform's offerings (`Q2`) |
| Clinical | Questionnaire, Question, Case, CaseStatusHistory, PatientTask, Clinician, Prescription, clinician messages | Probably the care platform |
| Commerce | Order, Subscription, SubscriptionRequest, Payment† | Ours, pharmacy and payment provider |
| Operations | Booking, ContactMessage, support threads, settings, AuditLog† | Our backend |
| Content | FAQ, BlogPost, LegalPage | Code today; optional tables (`Q33`) |

If the platform owns a record, store only its external ID, the link to our patient, and whatever you must cache.

**Recommended database (proposed):** a relational one such as PostgreSQL. The data is strongly related.

## Relationships

```mermaid
erDiagram
    USER ||--o| PATIENT_PROFILE : has
    USER ||--o{ SESSION : has
    PATIENT_PROFILE ||--o{ INTAKE : submits
    INTAKE ||--o{ INTAKE_ANSWER : contains
    INTAKE ||--o| CASE : creates
    PATIENT_PROFILE ||--o{ CASE : has
    CASE ||--o{ CASE_STATUS_HISTORY : records
    CASE ||--o{ PATIENT_TASK : lists
    CLINICIAN |o--o{ CASE : reviews
    CASE ||--o{ PRESCRIPTION : results_in
    PRESCRIPTION ||--o{ ORDER : ships_as
    PATIENT_PROFILE ||--o{ SUBSCRIPTION : pays
    SUBSCRIPTION ||--o{ ORDER : schedules
    SUBSCRIPTION ||--o{ SUBSCRIPTION_REQUEST : receives
    PRESCRIPTION ||--o{ REFILL_REQUEST : receives
    PATIENT_PROFILE ||--o{ MESSAGE_THREAD : owns
    MESSAGE_THREAD ||--o{ MESSAGE : contains
    MESSAGE ||--o{ MESSAGE_ATTACHMENT : has
    PATIENT_PROFILE ||--o{ DOCUMENT : owns
    PATIENT_PROFILE ||--o{ DOCUMENT_REQUEST : receives
    FILE_OBJECT ||--o{ DOCUMENT : stores
    FILE_OBJECT ||--o{ MESSAGE_ATTACHMENT : stores
    CATEGORY ||--o{ PRODUCT : contains
    CATEGORY ||--o{ PRODUCT_GROUP : shows
    PRODUCT_GROUP }o--o{ PRODUCT : lists
    PRODUCT ||--o{ PLAN_PRICE : priced_by
    PRODUCT ||--o{ INTAKE : selected_in
```

## Conventions (proposed)

- Primary key `id` on every table. `createdAt†`, `updatedAt†` on every table (not repeated below).
- Money stored as integer cents†; the API converts to dollars.
- **Req.** = required. "FK" = foreign key.
- Health and identity data: encrypt at rest†, restrict access†, keep an audit log† (`Q34`).

## Accounts

### User
| Field | Type | Req. | Notes |
|---|---|---|---|
| id† | uuid | yes | |
| email | string | yes | unique, stored lowercase |
| role† | enum `member`, `admin` | yes | admin roles unknown (`Q11`) |
| lastLoginAt† | datetime | no | |

No password: sign-in is by emailed code.

### OtpCode†
| Field | Type | Req. | Notes |
|---|---|---|---|
| email | string | yes | |
| codeHash | string | yes | never store the code itself |
| expiresAt | datetime | yes | |
| attempts | int | yes | |
| consumedAt | datetime | no | single use |

### Session†
| Field | Type | Req. | Notes |
|---|---|---|---|
| userId | FK User | yes | |
| tokenHash | string | yes | |
| signedInAt | datetime | yes | the only session fields the frontend has are `email` and `signedInAt` |
| expiresAt, revokedAt | datetime | yes / no | |

### PatientProfile
| Field | Type | Req. | Notes |
|---|---|---|---|
| id | string | yes | shown to admin as `patient_id` |
| userId† | FK User | yes | unique |
| firstName, lastName | string | yes | |
| email | string | yes | same as User |
| phone | string | no | 10 digits |
| phoneType | enum `cell`, `home`, `work` | if phone | from intake |
| dateOfBirth | date | yes | read-only for the patient |
| gender | enum `female`, `male`, `prefer-not` | yes | "sex assigned at birth" (`Q16`) |
| line1, city, zip | string | yes | |
| line2 | string | no | |
| state | FK State | yes | read-only for the patient |
| emailOptIn | bool | yes | default true |
| smsOptIn | bool | yes | default false; needs a phone |
| reminders | bool | yes | default true |
| status | enum `active`, `at-risk`, `inactive` | yes | rules unknown (`Q32`) |
| idVerificationStatus | enum `verified`, `pending` | yes | |
| idVerificationScore | int | no | source unknown (`Q18`) |

**Never** store a Social Security number; the product never asks for one.

## Catalog

### Category
| Field | Type | Req. | Notes |
|---|---|---|---|
| slug | string | yes | unique; five values today: `weight-management`, `anti-aging`, `sexual-health`, `peptides`, `hormone-therapy` |
| name, headline, subline, heroTitle, heroDescription, image | string | yes | |
| chips | string[] | yes | |
| faqIds | string[] | yes | |
| sortOrder† | int | yes | |

### ProductGroup
| Field | Type | Req. | Notes |
|---|---|---|---|
| id | string | yes | used as a page anchor (`hair-loss`, `skincare`, `womens-hormones`, `mens-hormones` …) |
| categorySlug | FK Category | yes | |
| title, subtitle | string | yes | |
| productSlugs | ordered link to Product | yes | join table† with `sortOrder†` |

### Product
| Field | Type | Req. | Notes |
|---|---|---|---|
| slug | string | yes | unique, used in URLs |
| categorySlug | FK Category | yes | |
| name, form, description, image | string | yes | |
| groupLabel, tagline | string | no | |
| pricingKind | enum `priced`, `after-review`, `unavailable` | yes | |
| unavailableReason | string | no | |
| whatYouGet, howToTake | string[] | yes | |
| sideEffectsIntro | string | yes | |
| sideEffectsItems | string[] | yes | may be empty |
| externalOfferingId† | string | no | link to the care platform |

### PlanPrice
| Field | Type | Req. | Notes |
|---|---|---|---|
| productSlug | FK Product | yes | |
| months | int: 1, 2, 3, 6, 12 | yes | unique with product |
| monthlyPrice | cents† | yes | only for `priced` products |

### State
| Field | Type | Req. | Notes |
|---|---|---|---|
| code | char(2) | yes | unique; 50 states and DC |
| name | string | yes | |
| available | bool | yes | |
| requiresVideoVisit | bool | yes | may need to be per product (`Q13`) |

## Intake

### Questionnaire / Question
| Field | Type | Req. | Notes |
|---|---|---|---|
| questionnaire id†, version† | string, int | yes | keep versions so old answers stay readable |
| categorySlug† / productSlug† | FK | no | assignment unknown (`Q14`) |
| question id | string | yes | |
| type | enum `single`, `multiple`, `yes-no`, `short-text`, `long-text`, `number`, `date`, `file`, `signature` | yes | |
| title | string | yes | |
| helper, inputLabel, placeholder, unit, criticalMessage | string | no | |
| required | bool | yes | |
| min, max | number | no | |
| extraField | `{label, placeholder}` | no | yes-no follow-up |
| options | list of `{id, label, critical: warn\|stop, exclusive}` | for choice types | |

### Intake (submission)
| Field | Type | Req. | Notes |
|---|---|---|---|
| patientId† | FK PatientProfile | after account exists | |
| stateCode | FK State | yes | |
| dateOfBirth | date | yes | |
| goal | FK Category | yes | |
| heightFt, heightIn | int | yes / no | |
| weightLb | number | yes | API field `health.weight` |
| bpSystolic, bpDiastolic | int | no | |
| medications, conditions, allergies | text | yes | |
| pregnant | enum `no`, `yes` | yes | asked to everyone (`Q17`) |
| productSlug | FK Product | yes | |
| months | int | no | null when price follows review |
| monthlyPriceAtSubmit†, dueTodayAtSubmit† | cents | no | keep what the patient saw |
| idFileId | FK FileObject | yes | |
| telehealthConsentAt†, termsConsentAt†, consentVersions† | datetime, string | yes | the UI collects two ticked boxes |
| status† | enum `submitted`, `rejected` | yes | |

BMI is calculated, not entered: `703 × lb / in²`, one decimal. Store it only if the platform needs it.

### IntakeAnswer
| Field | Type | Req. | Notes |
|---|---|---|---|
| intakeId | FK Intake | yes | |
| questionId | FK Question | yes | unique with intake |
| value | json (string or string[]) | per question | |
| details | text | no | yes-no follow-up |
| fileId | FK FileObject | no | file questions |
| flaggedCritical† | bool | yes | shown to admin as "critical answers" |

## Care

### Case
| Field | Type | Req. | Notes |
|---|---|---|---|
| id | string | yes | like `CRX-4021` |
| patientId | FK PatientProfile | yes | UI assumes one active case (`Q20`) |
| intakeId† | FK Intake | no | |
| productSlug / productName | FK Product, string | yes | |
| status | enum `created`, `assigned`, `waiting`, `support`, `approved`, `processing`, `completed`, `cancelled` | yes | |
| onHold | bool | yes | separate from status |
| holdReason | string | no | only when on hold |
| clinicianId† | FK Clinician | no | |
| sync | enum `async`, `live` | yes | live video or not |
| tag | string | yes | admin filter, for example `GLP-1` (`Q32`) |
| clinicalNote | text | no | admin read-only |
| videoVisitUrl† | string | no | |
| externalCaseId† | string | no | |

### CaseStatusHistory
`caseId` (FK), `status` (same enum), `at` (datetime), `note` (string). All required. Append only†.

### PatientTask
`id`, `caseId` (FK†), `title`, `description`, `kind` (`upload`, `video`), `actionLabel`, `actionHref`, `completedAt†`.

### Clinician
`id†`, `name`, `suffix` (for example `MD`), `online` (bool), `externalId†`.

### Prescription
| Field | Type | Req. | Notes |
|---|---|---|---|
| id | string | yes | |
| patientId†, caseId† | FK | yes | |
| name, pharmacy, directions | string | yes | |
| quantity, daysSupply | string | yes | display text in the UI (`1 vial`, `28 days`) |
| refillsRemaining | int | yes | not negative† |
| image | string | yes | |

### RefillRequest
`id†`, `patientId†`, `prescriptionId†` (FK), `weight` (70–700), `sideEffects` (`none`, `mild`, `significant`), `sideEffectDetails` (required unless `none`), `adherence` (`all`, `most`, `few`), `notes` (optional), `confirmedAt†`, `status†` (`requested`, `approved`, `rejected`).

## Commerce

### Order
| Field | Type | Req. | Notes |
|---|---|---|---|
| id | string | yes | |
| number | string | yes | unique, like `ORD-88412` |
| patientId†, prescriptionId†, subscriptionId† | FK | yes / yes / no | |
| sequenceNumber†, sequenceTotal† | int | yes | the UI shows `1 of 6` |
| productName | string | yes | |
| status | enum `upcoming`, `scheduled`, `received`, `in-fulfillment`, `shipped`, `delivered`, `cancelled` | yes | |
| scheduledFor | date | no | |
| trackingNumber | string | no | |
| carrier† | string | no | (`Q36`) |

### Subscription
`id†`, `patientId†` (FK), `productSlug†` (FK), `planName`, `monthlyPrice` (cents†), `months†`, `renewsOn` (date), `status` (`active`, `paused`, `cancelled`).

### SubscriptionRequest†
`id`, `subscriptionId` (FK), `type` (`pause`, `cancel`), `months` (1–3, pause only), `reason` (cancel, 5+ characters), `status` (`requested`, `done`, `rejected`).

### Payment†
Not designed (`Q4`, `Q5`). Store only the provider's references, amount and status. Never store card numbers or CVC.

## Messaging and files

### MessageThread
| Field | Type | Req. | Notes |
|---|---|---|---|
| id | string | yes | |
| patientId† | FK PatientProfile | yes | |
| inbox | enum `clinician`, `support` | yes | |
| subject | string | yes | "New conversation" until set |
| archived | bool | yes | archived threads are read-only |
| patientUnreadCount / patientLastReadAt† | int / datetime | yes | API field `unread` |
| staffLastReadAt† | datetime | no | admin `unread` flag |

The patient's **support** threads and the admin Support inbox are the same records (proposed). The mock data models them separately (`MessageThread` and `SupportConversation`).

### Message
| Field | Type | Req. | Notes |
|---|---|---|---|
| threadId† | FK MessageThread | yes | |
| author | enum `patient`, `clinician`, `support`, `system` | yes | |
| authorUserId† | FK User | no | null for system |
| authorName | string | yes | |
| body | text | yes | up to 2000 characters; may be empty if it has attachments |
| sentAt | datetime | yes | |
| readAt† | datetime | no | gives `receipt` = `sent` or `read` |
| deletedAt† | datetime | no | soft delete |

### MessageAttachment
`messageId` (FK†), `fileId†` (FK), `name`, `size` (display text), `kind` (`pdf`, `image`). At most 3 per message.

### FileObject†
`id`, `ownerPatientId` (null during intake), `purpose` (`intake-id`, `intake-lab`, `document-request`, `message-attachment`, `provider-document`), `name`, `mimeType`, `sizeBytes`, `storageKey`, `scanStatus` (`pending`, `clean`, `rejected`), `expiresAt` (for abandoned intake uploads).

### Document
| Field | Type | Req. | Notes |
|---|---|---|---|
| id | string | yes | |
| patientId†, fileId† | FK | yes | |
| name, type | string | yes | types seen: Driver's license, Clinician letter, Medical necessity, Lab results |
| statusLabel | string | yes | seen: `Ready · Scanned`, `Available`, `Processed` |
| statusTone | enum `success`, `info`, `neutral` | yes | |
| action | enum `View`, `Download` | yes | |

### DocumentRequest
`id`, `patientId†` (FK), `title`, `description`, `accept†`, `maxMb†`, `status†` (`open`, `submitted`), `documentId†` (FK).

## Operations

### Booking
| Field | Type | Req. | Notes |
|---|---|---|---|
| topicId | string | yes | four values today |
| slotStart | datetime | yes | unique per calendar† |
| timeZone | string (IANA) | yes | |
| contactMethod | enum `video`, `phone` | yes | |
| firstName, lastName, email | string | yes | |
| phone | string | if phone | |
| state, notes | string | no | |
| consentAt† | datetime | yes | |
| status† | enum `confirmed`, `cancelled` | yes | |
| externalEventId† | string | no | calendar service |

### ContactMessage
`name`, `email`, `topic` (`general`, `treatments`, `account`, `shipping`, `partnership`), `message` (10+ characters), `privacyConfirmed` (true), `status†`.

### NotificationSettings (single row†)
`emailPatientOnMessage` (default true), `emailSupportOnInternal` (default true), `smsPatients` (default false).

### SupportEmails (single row†)
`customerSupport` (required), `operationsSupport`, `escalationSupport` (optional).

### AuditLog†
`actorUserId`, `action`, `entity`, `entityId`, `at`, `ip`. For reads and writes of patient records.

## Content (optional, `Q33`)

- **FAQ:** `id`, `question`, `answer`.
- **BlogPost:** `slug` (unique), `title`, `excerpt`, `category`, `readMinutes`, `publishedAt`, `image`, `body` (list of `{heading?, paragraphs[]}`).
- **LegalPage:** `slug` (unique), `title`, `summary`, `body†`, `version†`.

## Important constraints (proposed)

1. `User.email` is unique and lowercase.
2. A patient can read only rows linked to their own `patientId`.
3. `Product.pricingKind = 'priced'` needs at least one `PlanPrice`; the other kinds have none.
4. `smsOptIn` requires a phone number.
5. Status history and audit log are never edited or deleted.
6. Intake stores the price shown at submission, so later price changes do not alter it.

## Inconsistencies in the sample data

Do not copy these into seed data:

- Case `CRX-4019` has state `NY`, but its patient lives in `CA`.
- Patient `pt_sample_002` is in `TX`, which the state list marks unavailable.
- Case `CRX-4020` is for `TX` and marked live video, which the state list does not require for TX.
