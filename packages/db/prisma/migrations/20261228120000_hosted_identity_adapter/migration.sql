-- AlterTable
ALTER TABLE "users" ADD COLUMN     "is_service_account" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "identity_directory_subjects" (
    "id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "organization_id" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "user_id" TEXT,
    "membership_id" TEXT,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "identity_directory_subjects_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "identity_adapter_replays" (
    "adapter_id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "replay_key" TEXT NOT NULL,
    "payload_digest" TEXT NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "receipt_request_id" TEXT,
    "receipt_outcome" TEXT,
    "receipt_retryable" BOOLEAN,
    "receipt_code" TEXT,

    CONSTRAINT "identity_adapter_replays_pkey" PRIMARY KEY ("adapter_id","organization_id","replay_key")
);

-- CreateTable
CREATE TABLE "identity_adapter_audits" (
    "id" TEXT NOT NULL,
    "recorded_at" TIMESTAMP(3) NOT NULL,
    "adapter_id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "request_id" TEXT NOT NULL,
    "replay_key" TEXT NOT NULL,
    "payload_digest" TEXT NOT NULL,
    "request_kind" TEXT NOT NULL,
    "operation" TEXT,
    "outcome" TEXT NOT NULL,
    "code" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "identity_adapter_audits_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "identity_directory_subjects_organization_id_email_idx" ON "identity_directory_subjects"("organization_id", "email");

-- CreateIndex
CREATE INDEX "identity_directory_subjects_user_id_idx" ON "identity_directory_subjects"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "identity_directory_subjects_organization_id_subject_key" ON "identity_directory_subjects"("organization_id", "subject");

-- CreateIndex
CREATE INDEX "identity_adapter_replays_expires_at_idx" ON "identity_adapter_replays"("expires_at");

-- CreateIndex
CREATE INDEX "identity_adapter_audits_organization_id_recorded_at_idx" ON "identity_adapter_audits"("organization_id", "recorded_at");

-- AddForeignKey
ALTER TABLE "identity_directory_subjects" ADD CONSTRAINT "identity_directory_subjects_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "identity_directory_subjects" ADD CONSTRAINT "identity_directory_subjects_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

