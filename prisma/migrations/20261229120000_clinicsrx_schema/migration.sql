-- Replaces the generic starter schema with the ClinicsRx schema.
--
-- SAFETY: this drops the starter tables. If any of them holds data the migration
-- stops and changes nothing. Export or remove that data first, then run it again.
DO $$
DECLARE
  t text;
  has_rows boolean;
BEGIN
  FOREACH t IN ARRAY ARRAY['accounts', 'users', 'ucodes', 'roles', 'permissions', 'permission_roles', 'role_users', 'notification_events', 'notifications', 'user_payment_methods', 'payment_transactions', 'SubsPlan', 'payment_methods', 'subscriptions', 'messages', 'attachments', 'conversations', 'memberships', 'blocks', 'call_sessions', 'call_participants', 'reports', 'faqs', 'contacts', 'social_medias', 'website_infos', 'settings', 'user_settings', '_PermissionToRole'] LOOP
    IF to_regclass(format('public.%I', t)) IS NOT NULL THEN
      EXECUTE format('SELECT EXISTS (SELECT 1 FROM public.%I)', t) INTO has_rows;
      IF has_rows THEN
        RAISE EXCEPTION 'Starter table "%" contains data. Back it up and empty it before running this migration.', t;
      END IF;
    END IF;
  END LOOP;
END $$;

DROP TABLE IF EXISTS "accounts" CASCADE;
DROP TABLE IF EXISTS "users" CASCADE;
DROP TABLE IF EXISTS "ucodes" CASCADE;
DROP TABLE IF EXISTS "roles" CASCADE;
DROP TABLE IF EXISTS "permissions" CASCADE;
DROP TABLE IF EXISTS "permission_roles" CASCADE;
DROP TABLE IF EXISTS "role_users" CASCADE;
DROP TABLE IF EXISTS "notification_events" CASCADE;
DROP TABLE IF EXISTS "notifications" CASCADE;
DROP TABLE IF EXISTS "user_payment_methods" CASCADE;
DROP TABLE IF EXISTS "payment_transactions" CASCADE;
DROP TABLE IF EXISTS "SubsPlan" CASCADE;
DROP TABLE IF EXISTS "payment_methods" CASCADE;
DROP TABLE IF EXISTS "subscriptions" CASCADE;
DROP TABLE IF EXISTS "messages" CASCADE;
DROP TABLE IF EXISTS "attachments" CASCADE;
DROP TABLE IF EXISTS "conversations" CASCADE;
DROP TABLE IF EXISTS "memberships" CASCADE;
DROP TABLE IF EXISTS "blocks" CASCADE;
DROP TABLE IF EXISTS "call_sessions" CASCADE;
DROP TABLE IF EXISTS "call_participants" CASCADE;
DROP TABLE IF EXISTS "reports" CASCADE;
DROP TABLE IF EXISTS "faqs" CASCADE;
DROP TABLE IF EXISTS "contacts" CASCADE;
DROP TABLE IF EXISTS "social_medias" CASCADE;
DROP TABLE IF EXISTS "website_infos" CASCADE;
DROP TABLE IF EXISTS "settings" CASCADE;
DROP TABLE IF EXISTS "user_settings" CASCADE;
DROP TABLE IF EXISTS "_PermissionToRole" CASCADE;
DROP TYPE IF EXISTS "CallKind" CASCADE;
DROP TYPE IF EXISTS "ConversationType" CASCADE;
DROP TYPE IF EXISTS "Interval" CASCADE;
DROP TYPE IF EXISTS "MemberRole" CASCADE;
DROP TYPE IF EXISTS "MessageKind" CASCADE;
DROP TYPE IF EXISTS "MessageStatus" CASCADE;
DROP TYPE IF EXISTS "ReportStatus" CASCADE;
DROP TYPE IF EXISTS "SubscriptionPlan" CASCADE;

-- CreateEnum
CREATE TYPE "UserRole" AS ENUM ('member', 'admin');

-- CreateEnum
CREATE TYPE "OtpPurpose" AS ENUM ('sign_in', 'email_change');

-- CreateEnum
CREATE TYPE "PhoneType" AS ENUM ('cell', 'home', 'work');

-- CreateEnum
CREATE TYPE "Gender" AS ENUM ('female', 'male', 'prefer-not');

-- CreateEnum
CREATE TYPE "PatientStatus" AS ENUM ('active', 'at-risk', 'inactive');

-- CreateEnum
CREATE TYPE "IdVerificationStatus" AS ENUM ('verified', 'pending');

-- CreateEnum
CREATE TYPE "PricingKind" AS ENUM ('priced', 'after-review', 'unavailable');

-- CreateEnum
CREATE TYPE "CaseStatus" AS ENUM ('created', 'assigned', 'waiting', 'support', 'approved', 'processing', 'completed', 'cancelled');

-- CreateEnum
CREATE TYPE "CaseSync" AS ENUM ('async', 'live');

-- CreateEnum
CREATE TYPE "MdiSyncState" AS ENUM ('awaiting_payment_method', 'pending', 'sending', 'synced', 'failed');

-- CreateEnum
CREATE TYPE "TaskKind" AS ENUM ('upload', 'video');

-- CreateEnum
CREATE TYPE "RequestStatus" AS ENUM ('requested', 'approved', 'done', 'rejected');

-- CreateEnum
CREATE TYPE "OrderStatus" AS ENUM ('upcoming', 'scheduled', 'received', 'in-fulfillment', 'shipped', 'delivered', 'cancelled');

-- CreateEnum
CREATE TYPE "SubscriptionStatus" AS ENUM ('pending', 'active', 'paused', 'cancelled');

-- CreateEnum
CREATE TYPE "SubscriptionRequestType" AS ENUM ('pause', 'cancel');

-- CreateEnum
CREATE TYPE "PaymentStatus" AS ENUM ('pending', 'succeeded', 'failed', 'refunded');

-- CreateEnum
CREATE TYPE "Inbox" AS ENUM ('clinician', 'support');

-- CreateEnum
CREATE TYPE "MessageAuthor" AS ENUM ('patient', 'clinician', 'support', 'system');

-- CreateEnum
CREATE TYPE "DeliveryState" AS ENUM ('local', 'pending', 'sent', 'failed');

-- CreateEnum
CREATE TYPE "FilePurpose" AS ENUM ('intake-id', 'intake-lab', 'document-request', 'message-attachment', 'provider-document');

-- CreateEnum
CREATE TYPE "ScanStatus" AS ENUM ('pending', 'clean', 'rejected');

-- CreateEnum
CREATE TYPE "StatusTone" AS ENUM ('success', 'info', 'neutral');

-- CreateEnum
CREATE TYPE "DocumentAction" AS ENUM ('View', 'Download');

-- CreateEnum
CREATE TYPE "DocumentRequestStatus" AS ENUM ('open', 'submitted');

-- CreateEnum
CREATE TYPE "DocumentRequestKind" AS ENUM ('drivers_license', 'intro_video', 'file');

-- CreateEnum
CREATE TYPE "ContactMethod" AS ENUM ('video', 'phone');

-- CreateEnum
CREATE TYPE "BookingStatus" AS ENUM ('confirmed', 'cancelled');

-- CreateEnum
CREATE TYPE "WebhookStatus" AS ENUM ('received', 'processed', 'ignored', 'failed');

-- CreateTable
CREATE TABLE "users" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "role" "UserRole" NOT NULL DEFAULT 'member',
    "name" TEXT,
    "lastLoginAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "passwordHash" TEXT,
    "totpSecretEnc" TEXT,
    "totpEnabledAt" TIMESTAMP(3),
    "totpLastStep" INTEGER,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "otp_codes" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "purpose" "OtpPurpose" NOT NULL,
    "userId" TEXT,
    "codeHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "consumedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "otp_codes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sessions" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "mfaPending" BOOLEAN NOT NULL DEFAULT false,
    "signedInAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),

    CONSTRAINT "sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "patient_profiles" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "firstName" TEXT NOT NULL,
    "lastName" TEXT NOT NULL,
    "phone" TEXT,
    "phoneType" "PhoneType",
    "dateOfBirth" DATE NOT NULL,
    "gender" "Gender" NOT NULL,
    "line1" TEXT NOT NULL,
    "line2" TEXT,
    "city" TEXT NOT NULL,
    "zip" TEXT NOT NULL,
    "stateCode" CHAR(2) NOT NULL,
    "emailOptIn" BOOLEAN NOT NULL DEFAULT true,
    "smsOptIn" BOOLEAN NOT NULL DEFAULT false,
    "reminders" BOOLEAN NOT NULL DEFAULT true,
    "status" "PatientStatus" NOT NULL DEFAULT 'active',
    "idVerificationStatus" "IdVerificationStatus" NOT NULL DEFAULT 'pending',
    "idVerificationScore" INTEGER,
    "healthEnc" TEXT,
    "pendingEmail" TEXT,
    "mdiPatientId" TEXT,
    "stripeCustomerId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "patient_profiles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "categories" (
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "headline" TEXT NOT NULL,
    "subline" TEXT NOT NULL,
    "heroTitle" TEXT NOT NULL,
    "heroDescription" TEXT NOT NULL,
    "image" TEXT NOT NULL,
    "chips" TEXT[],
    "faqIds" TEXT[],
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "categories_pkey" PRIMARY KEY ("slug")
);

-- CreateTable
CREATE TABLE "product_groups" (
    "id" TEXT NOT NULL,
    "categorySlug" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "subtitle" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "product_groups_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "product_group_items" (
    "groupId" TEXT NOT NULL,
    "productSlug" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "product_group_items_pkey" PRIMARY KEY ("groupId","productSlug")
);

-- CreateTable
CREATE TABLE "products" (
    "slug" TEXT NOT NULL,
    "categorySlug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "form" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "image" TEXT NOT NULL,
    "groupLabel" TEXT,
    "tagline" TEXT,
    "pricingKind" "PricingKind" NOT NULL,
    "unavailableReason" TEXT,
    "whatYouGet" TEXT[],
    "howToTake" TEXT[],
    "sideEffectsIntro" TEXT NOT NULL,
    "sideEffectsItems" TEXT[],
    "tag" TEXT NOT NULL,
    "mdiOfferingId" TEXT,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "products_pkey" PRIMARY KEY ("slug")
);

-- CreateTable
CREATE TABLE "plan_prices" (
    "productSlug" TEXT NOT NULL,
    "months" INTEGER NOT NULL,
    "monthlyPriceCents" INTEGER NOT NULL,

    CONSTRAINT "plan_prices_pkey" PRIMARY KEY ("productSlug","months")
);

-- CreateTable
CREATE TABLE "states" (
    "code" CHAR(2) NOT NULL,
    "name" TEXT NOT NULL,
    "available" BOOLEAN NOT NULL DEFAULT true,
    "requiresVideoVisit" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "states_pkey" PRIMARY KEY ("code")
);

-- CreateTable
CREATE TABLE "questionnaires" (
    "key" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "categorySlug" TEXT,
    "productSlug" TEXT,
    "questions" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "questionnaires_pkey" PRIMARY KEY ("key","version")
);

-- CreateTable
CREATE TABLE "intakes" (
    "id" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "idempotencyKey" TEXT,
    "payloadHash" TEXT NOT NULL,
    "stateCode" CHAR(2) NOT NULL,
    "goal" TEXT NOT NULL,
    "productSlug" TEXT NOT NULL,
    "months" INTEGER,
    "monthlyPriceCentsAtSubmit" INTEGER,
    "dueTodayCentsAtSubmit" INTEGER,
    "questionnaireKey" TEXT NOT NULL,
    "questionnaireVersion" INTEGER NOT NULL,
    "healthEnc" TEXT NOT NULL,
    "answersEnc" TEXT NOT NULL,
    "hasCriticalAnswers" BOOLEAN NOT NULL DEFAULT false,
    "idFileId" TEXT NOT NULL,
    "requiresVideoVisit" BOOLEAN NOT NULL DEFAULT false,
    "telehealthConsentAt" TIMESTAMP(3) NOT NULL,
    "termsConsentAt" TIMESTAMP(3) NOT NULL,
    "consentVersions" JSONB NOT NULL,
    "consentIp" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "intakes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cases" (
    "id" TEXT NOT NULL,
    "number" SERIAL NOT NULL,
    "patientId" TEXT NOT NULL,
    "intakeId" TEXT,
    "productSlug" TEXT NOT NULL,
    "productName" TEXT NOT NULL,
    "status" "CaseStatus" NOT NULL DEFAULT 'created',
    "onHold" BOOLEAN NOT NULL DEFAULT false,
    "holdReason" TEXT,
    "clinicianName" TEXT,
    "clinicianSuffix" TEXT,
    "clinicianMdiId" TEXT,
    "sync" "CaseSync" NOT NULL DEFAULT 'async',
    "tag" TEXT NOT NULL,
    "stateCode" CHAR(2) NOT NULL,
    "clinicalNoteEnc" TEXT,
    "mdiCaseId" TEXT,
    "mdiState" "MdiSyncState" NOT NULL DEFAULT 'pending',
    "mdiError" TEXT,
    "mdiSyncedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "cases_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "case_status_history" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "status" "CaseStatus" NOT NULL,
    "note" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "case_status_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "patient_tasks" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "kind" "TaskKind" NOT NULL,
    "actionLabel" TEXT NOT NULL,
    "actionHref" TEXT NOT NULL,
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "patient_tasks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "prescriptions" (
    "id" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "mdiId" TEXT,
    "name" TEXT NOT NULL,
    "pharmacy" TEXT NOT NULL,
    "directions" TEXT NOT NULL,
    "quantity" TEXT NOT NULL,
    "daysSupply" TEXT NOT NULL,
    "refillsRemaining" INTEGER NOT NULL,
    "image" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "prescriptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "refill_requests" (
    "id" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "prescriptionId" TEXT NOT NULL,
    "detailsEnc" TEXT NOT NULL,
    "urgent" BOOLEAN NOT NULL DEFAULT false,
    "confirmedAt" TIMESTAMP(3) NOT NULL,
    "status" "RequestStatus" NOT NULL DEFAULT 'requested',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "refill_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "orders" (
    "id" TEXT NOT NULL,
    "seq" SERIAL NOT NULL,
    "patientId" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "mdiId" TEXT,
    "sequenceNumber" INTEGER NOT NULL,
    "sequenceTotal" INTEGER NOT NULL,
    "productName" TEXT NOT NULL,
    "status" "OrderStatus" NOT NULL,
    "scheduledFor" DATE,
    "trackingNumber" TEXT,
    "trackingUrl" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "subscriptions" (
    "id" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "productSlug" TEXT NOT NULL,
    "planName" TEXT NOT NULL,
    "monthlyPriceCents" INTEGER NOT NULL,
    "months" INTEGER NOT NULL,
    "startedOn" DATE,
    "renewsOn" DATE,
    "status" "SubscriptionStatus" NOT NULL DEFAULT 'pending',
    "stripeSetupIntentId" TEXT,
    "stripePaymentMethodId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "subscriptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "subscription_requests" (
    "id" TEXT NOT NULL,
    "number" SERIAL NOT NULL,
    "subscriptionId" TEXT NOT NULL,
    "type" "SubscriptionRequestType" NOT NULL,
    "months" INTEGER,
    "reason" TEXT,
    "status" "RequestStatus" NOT NULL DEFAULT 'requested',
    "resolvedAt" TIMESTAMP(3),
    "resolvedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "subscription_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payments" (
    "id" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "subscriptionId" TEXT NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'usd',
    "status" "PaymentStatus" NOT NULL DEFAULT 'pending',
    "attempt" INTEGER NOT NULL DEFAULT 1,
    "stripePaymentIntentId" TEXT,
    "stripePaymentMethodId" TEXT NOT NULL,
    "failureCode" TEXT,
    "paidAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "message_threads" (
    "id" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "inbox" "Inbox" NOT NULL,
    "subject" TEXT NOT NULL,
    "archived" BOOLEAN NOT NULL DEFAULT false,
    "patientLastReadAt" TIMESTAMP(3),
    "staffLastReadAt" TIMESTAMP(3),
    "lastMessageAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "message_threads_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "messages" (
    "id" TEXT NOT NULL,
    "threadId" TEXT NOT NULL,
    "author" "MessageAuthor" NOT NULL,
    "authorUserId" TEXT,
    "authorName" TEXT NOT NULL,
    "bodyEnc" TEXT NOT NULL,
    "sentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "readAt" TIMESTAMP(3),
    "deletedAt" TIMESTAMP(3),
    "mdiId" TEXT,
    "delivery" "DeliveryState" NOT NULL DEFAULT 'local',

    CONSTRAINT "messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "message_attachments" (
    "messageId" TEXT NOT NULL,
    "fileId" TEXT NOT NULL,

    CONSTRAINT "message_attachments_pkey" PRIMARY KEY ("messageId","fileId")
);

-- CreateTable
CREATE TABLE "files" (
    "id" TEXT NOT NULL,
    "patientId" TEXT,
    "uploadTokenHash" TEXT,
    "purpose" "FilePurpose" NOT NULL,
    "name" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "storageKey" TEXT NOT NULL,
    "scanStatus" "ScanStatus" NOT NULL DEFAULT 'pending',
    "usedAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3),
    "mdiFileId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "files_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "documents" (
    "id" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "fileId" TEXT NOT NULL,
    "caseId" TEXT,
    "name" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "statusLabel" TEXT NOT NULL,
    "statusTone" "StatusTone" NOT NULL,
    "action" "DocumentAction" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "document_requests" (
    "id" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "caseId" TEXT,
    "kind" "DocumentRequestKind" NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "status" "DocumentRequestStatus" NOT NULL DEFAULT 'open',
    "documentId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "document_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bookings" (
    "id" TEXT NOT NULL,
    "topicId" TEXT NOT NULL,
    "slotStart" TIMESTAMP(3) NOT NULL,
    "timeZone" TEXT NOT NULL,
    "contactMethod" "ContactMethod" NOT NULL,
    "firstName" TEXT NOT NULL,
    "lastName" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "phone" TEXT,
    "stateCode" CHAR(2),
    "notesEnc" TEXT,
    "consentAt" TIMESTAMP(3) NOT NULL,
    "status" "BookingStatus" NOT NULL DEFAULT 'confirmed',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "bookings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "contact_messages" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "topic" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "contact_messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app_settings" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "emailPatientOnMessage" BOOLEAN NOT NULL DEFAULT true,
    "emailSupportOnInternal" BOOLEAN NOT NULL DEFAULT true,
    "smsPatients" BOOLEAN NOT NULL DEFAULT false,
    "customerSupport" TEXT NOT NULL DEFAULT 'support@clinicsrx.com',
    "operationsSupport" TEXT NOT NULL DEFAULT '',
    "escalationSupport" TEXT NOT NULL DEFAULT '',

    CONSTRAINT "app_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_logs" (
    "id" BIGSERIAL NOT NULL,
    "actorUserId" TEXT,
    "action" TEXT NOT NULL,
    "entity" TEXT NOT NULL,
    "entityId" TEXT,
    "ip" TEXT,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "webhook_events" (
    "id" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "payloadEnc" TEXT NOT NULL,
    "status" "WebhookStatus" NOT NULL DEFAULT 'received',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processedAt" TIMESTAMP(3),

    CONSTRAINT "webhook_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "faqs" (
    "id" TEXT NOT NULL,
    "question" TEXT NOT NULL,
    "answer" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "faqs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "blog_posts" (
    "slug" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "excerpt" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "readMinutes" INTEGER NOT NULL,
    "publishedAt" DATE NOT NULL,
    "image" TEXT NOT NULL,
    "body" JSONB NOT NULL,

    CONSTRAINT "blog_posts_pkey" PRIMARY KEY ("slug")
);

-- CreateTable
CREATE TABLE "legal_pages" (
    "slug" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "body" TEXT,
    "version" TEXT NOT NULL DEFAULT 'draft',

    CONSTRAINT "legal_pages_pkey" PRIMARY KEY ("slug")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE INDEX "otp_codes_email_purpose_createdAt_idx" ON "otp_codes"("email", "purpose", "createdAt");

-- CreateIndex
CREATE INDEX "otp_codes_expiresAt_idx" ON "otp_codes"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "sessions_tokenHash_key" ON "sessions"("tokenHash");

-- CreateIndex
CREATE INDEX "sessions_userId_idx" ON "sessions"("userId");

-- CreateIndex
CREATE INDEX "sessions_expiresAt_idx" ON "sessions"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "patient_profiles_userId_key" ON "patient_profiles"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "patient_profiles_mdiPatientId_key" ON "patient_profiles"("mdiPatientId");

-- CreateIndex
CREATE UNIQUE INDEX "patient_profiles_stripeCustomerId_key" ON "patient_profiles"("stripeCustomerId");

-- CreateIndex
CREATE INDEX "patient_profiles_lastName_firstName_idx" ON "patient_profiles"("lastName", "firstName");

-- CreateIndex
CREATE INDEX "products_categorySlug_idx" ON "products"("categorySlug");

-- CreateIndex
CREATE UNIQUE INDEX "intakes_idempotencyKey_key" ON "intakes"("idempotencyKey");

-- CreateIndex
CREATE INDEX "intakes_patientId_idx" ON "intakes"("patientId");

-- CreateIndex
CREATE UNIQUE INDEX "cases_number_key" ON "cases"("number");

-- CreateIndex
CREATE UNIQUE INDEX "cases_intakeId_key" ON "cases"("intakeId");

-- CreateIndex
CREATE UNIQUE INDEX "cases_mdiCaseId_key" ON "cases"("mdiCaseId");

-- CreateIndex
CREATE INDEX "cases_patientId_createdAt_idx" ON "cases"("patientId", "createdAt");

-- CreateIndex
CREATE INDEX "cases_status_idx" ON "cases"("status");

-- CreateIndex
CREATE INDEX "cases_mdiState_idx" ON "cases"("mdiState");

-- CreateIndex
CREATE INDEX "case_status_history_caseId_at_idx" ON "case_status_history"("caseId", "at");

-- CreateIndex
CREATE UNIQUE INDEX "patient_tasks_caseId_key_key" ON "patient_tasks"("caseId", "key");

-- CreateIndex
CREATE UNIQUE INDEX "prescriptions_mdiId_key" ON "prescriptions"("mdiId");

-- CreateIndex
CREATE INDEX "prescriptions_patientId_createdAt_idx" ON "prescriptions"("patientId", "createdAt");

-- CreateIndex
CREATE INDEX "refill_requests_patientId_idx" ON "refill_requests"("patientId");

-- CreateIndex
CREATE UNIQUE INDEX "orders_seq_key" ON "orders"("seq");

-- CreateIndex
CREATE UNIQUE INDEX "orders_mdiId_key" ON "orders"("mdiId");

-- CreateIndex
CREATE INDEX "orders_patientId_idx" ON "orders"("patientId");

-- CreateIndex
CREATE UNIQUE INDEX "subscriptions_caseId_key" ON "subscriptions"("caseId");

-- CreateIndex
CREATE UNIQUE INDEX "subscriptions_stripeSetupIntentId_key" ON "subscriptions"("stripeSetupIntentId");

-- CreateIndex
CREATE INDEX "subscriptions_patientId_createdAt_idx" ON "subscriptions"("patientId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "subscription_requests_number_key" ON "subscription_requests"("number");

-- CreateIndex
CREATE INDEX "subscription_requests_subscriptionId_status_idx" ON "subscription_requests"("subscriptionId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "payments_stripePaymentIntentId_key" ON "payments"("stripePaymentIntentId");

-- CreateIndex
CREATE UNIQUE INDEX "payments_subscriptionId_attempt_key" ON "payments"("subscriptionId", "attempt");

-- CreateIndex
CREATE INDEX "message_threads_patientId_idx" ON "message_threads"("patientId");

-- CreateIndex
CREATE INDEX "message_threads_inbox_lastMessageAt_idx" ON "message_threads"("inbox", "lastMessageAt");

-- CreateIndex
CREATE UNIQUE INDEX "messages_mdiId_key" ON "messages"("mdiId");

-- CreateIndex
CREATE INDEX "messages_threadId_sentAt_idx" ON "messages"("threadId", "sentAt");

-- CreateIndex
CREATE INDEX "messages_delivery_idx" ON "messages"("delivery");

-- CreateIndex
CREATE UNIQUE INDEX "message_attachments_fileId_key" ON "message_attachments"("fileId");

-- CreateIndex
CREATE UNIQUE INDEX "files_storageKey_key" ON "files"("storageKey");

-- CreateIndex
CREATE INDEX "files_expiresAt_idx" ON "files"("expiresAt");

-- CreateIndex
CREATE INDEX "files_patientId_idx" ON "files"("patientId");

-- CreateIndex
CREATE INDEX "documents_patientId_idx" ON "documents"("patientId");

-- CreateIndex
CREATE INDEX "document_requests_patientId_status_idx" ON "document_requests"("patientId", "status");

-- CreateIndex
CREATE INDEX "bookings_slotStart_idx" ON "bookings"("slotStart");

-- CreateIndex
CREATE INDEX "audit_logs_entity_entityId_idx" ON "audit_logs"("entity", "entityId");

-- CreateIndex
CREATE INDEX "audit_logs_actorUserId_at_idx" ON "audit_logs"("actorUserId", "at");

-- CreateIndex
CREATE INDEX "webhook_events_status_receivedAt_idx" ON "webhook_events"("status", "receivedAt");

-- CreateIndex
CREATE UNIQUE INDEX "webhook_events_provider_externalId_key" ON "webhook_events"("provider", "externalId");

-- AddForeignKey
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_profiles" ADD CONSTRAINT "patient_profiles_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_profiles" ADD CONSTRAINT "patient_profiles_stateCode_fkey" FOREIGN KEY ("stateCode") REFERENCES "states"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_groups" ADD CONSTRAINT "product_groups_categorySlug_fkey" FOREIGN KEY ("categorySlug") REFERENCES "categories"("slug") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_group_items" ADD CONSTRAINT "product_group_items_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "product_groups"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_group_items" ADD CONSTRAINT "product_group_items_productSlug_fkey" FOREIGN KEY ("productSlug") REFERENCES "products"("slug") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "products" ADD CONSTRAINT "products_categorySlug_fkey" FOREIGN KEY ("categorySlug") REFERENCES "categories"("slug") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "plan_prices" ADD CONSTRAINT "plan_prices_productSlug_fkey" FOREIGN KEY ("productSlug") REFERENCES "products"("slug") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "intakes" ADD CONSTRAINT "intakes_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "patient_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "intakes" ADD CONSTRAINT "intakes_productSlug_fkey" FOREIGN KEY ("productSlug") REFERENCES "products"("slug") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "intakes" ADD CONSTRAINT "intakes_questionnaireKey_questionnaireVersion_fkey" FOREIGN KEY ("questionnaireKey", "questionnaireVersion") REFERENCES "questionnaires"("key", "version") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cases" ADD CONSTRAINT "cases_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "patient_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cases" ADD CONSTRAINT "cases_intakeId_fkey" FOREIGN KEY ("intakeId") REFERENCES "intakes"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "case_status_history" ADD CONSTRAINT "case_status_history_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "cases"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_tasks" ADD CONSTRAINT "patient_tasks_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "cases"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prescriptions" ADD CONSTRAINT "prescriptions_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "patient_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prescriptions" ADD CONSTRAINT "prescriptions_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "cases"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refill_requests" ADD CONSTRAINT "refill_requests_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "patient_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refill_requests" ADD CONSTRAINT "refill_requests_prescriptionId_fkey" FOREIGN KEY ("prescriptionId") REFERENCES "prescriptions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "patient_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "cases"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "patient_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "cases"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_productSlug_fkey" FOREIGN KEY ("productSlug") REFERENCES "products"("slug") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subscription_requests" ADD CONSTRAINT "subscription_requests_subscriptionId_fkey" FOREIGN KEY ("subscriptionId") REFERENCES "subscriptions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "patient_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_subscriptionId_fkey" FOREIGN KEY ("subscriptionId") REFERENCES "subscriptions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "message_threads" ADD CONSTRAINT "message_threads_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "patient_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "messages" ADD CONSTRAINT "messages_threadId_fkey" FOREIGN KEY ("threadId") REFERENCES "message_threads"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "message_attachments" ADD CONSTRAINT "message_attachments_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "messages"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "message_attachments" ADD CONSTRAINT "message_attachments_fileId_fkey" FOREIGN KEY ("fileId") REFERENCES "files"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "files" ADD CONSTRAINT "files_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "patient_profiles"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "patient_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_fileId_fkey" FOREIGN KEY ("fileId") REFERENCES "files"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_requests" ADD CONSTRAINT "document_requests_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "patient_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_requests" ADD CONSTRAINT "document_requests_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "documents"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- One confirmed booking per time slot.
CREATE UNIQUE INDEX "bookings_confirmed_slot_key" ON "bookings" ("slotStart") WHERE "status" = 'confirmed';

-- One open request of each type per subscription, and one open refill per prescription.
CREATE UNIQUE INDEX "subscription_requests_open_key" ON "subscription_requests" ("subscriptionId", "type") WHERE "status" = 'requested';
CREATE UNIQUE INDEX "refill_requests_open_key" ON "refill_requests" ("prescriptionId") WHERE "status" = 'requested';

-- Each patient has one clinician conversation.
CREATE UNIQUE INDEX "message_threads_clinician_key" ON "message_threads" ("patientId") WHERE "inbox" = 'clinician';

-- Text messages need a phone number.
ALTER TABLE "patient_profiles" ADD CONSTRAINT "patient_sms_needs_phone" CHECK (NOT "smsOptIn" OR "phone" IS NOT NULL);
ALTER TABLE "prescriptions" ADD CONSTRAINT "prescription_refills_not_negative" CHECK ("refillsRemaining" >= 0);
ALTER TABLE "app_settings" ADD CONSTRAINT "app_settings_single_row" CHECK ("id" = 1);

-- Numbers shown to people start above the sample data in the frontend.
ALTER SEQUENCE "cases_number_seq" RESTART WITH 5001;
ALTER SEQUENCE "orders_seq_seq" RESTART WITH 90001;

-- Status history and the audit log can only be added to.
CREATE FUNCTION "forbid_change"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "audit_logs_append_only" BEFORE UPDATE OR DELETE ON "audit_logs" FOR EACH ROW EXECUTE FUNCTION "forbid_change"();
CREATE TRIGGER "case_status_history_append_only" BEFORE UPDATE OR DELETE ON "case_status_history" FOR EACH ROW EXECUTE FUNCTION "forbid_change"();
