-- CreateEnum
CREATE TYPE "installation_mode" AS ENUM ('self_hosted', 'managed_dedicated', 'managed_shared');

-- CreateEnum
CREATE TYPE "bootstrap_claim_status" AS ENUM ('pending', 'claimed', 'expired', 'revoked');

-- CreateTable
CREATE TABLE "installations" (
    "id" TEXT NOT NULL,
    "singleton" BOOLEAN NOT NULL DEFAULT true,
    "mode" "installation_mode" NOT NULL,
    "release_version" TEXT NOT NULL,
    "schema_version" TEXT NOT NULL,
    "deployment_contract_version" TEXT NOT NULL,
    "control_plane_contract_version" TEXT,
    "archive_format_version" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "installations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bootstrap_claims" (
    "id" TEXT NOT NULL,
    "installation_id" TEXT NOT NULL,
    "organization_id" TEXT,
    "token_hash" BYTEA NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "claimed_at" TIMESTAMP(3),
    "claimed_by_user_id" TEXT,
    "authorized_by" TEXT NOT NULL,
    "status" "bootstrap_claim_status" NOT NULL DEFAULT 'pending',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "bootstrap_claims_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "installations_singleton_key" ON "installations"("singleton");

-- AddCheckConstraint
ALTER TABLE "installations" ADD CONSTRAINT "installations_singleton_true" CHECK ("singleton" = true);

-- CreateIndex
CREATE UNIQUE INDEX "bootstrap_claims_token_hash_key" ON "bootstrap_claims"("token_hash");

-- CreateIndex
CREATE INDEX "bootstrap_claims_installation_id_status_idx" ON "bootstrap_claims"("installation_id", "status");

-- CreateIndex
CREATE INDEX "bootstrap_claims_expires_at_idx" ON "bootstrap_claims"("expires_at");

-- AddForeignKey
ALTER TABLE "bootstrap_claims" ADD CONSTRAINT "bootstrap_claims_installation_id_fkey" FOREIGN KEY ("installation_id") REFERENCES "installations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
