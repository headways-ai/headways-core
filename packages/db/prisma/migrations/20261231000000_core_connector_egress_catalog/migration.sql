-- Core connector/egress catalog: connector definitions, per-organization
-- enablement (a missing OrgConnector row denies use, FR-014a), and tenant
-- connections used by the egress allow-list store.
-- CreateTable
CREATE TABLE "connectors" (
    "id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "key" TEXT NOT NULL,
    "identity" TEXT NOT NULL DEFAULT 'personal',
    "display_name" TEXT NOT NULL,
    "logo_url" TEXT,
    "integration_type" TEXT NOT NULL DEFAULT 'first_party',
    "auth_type" TEXT NOT NULL DEFAULT 'oauth-server',
    "config_template" JSONB NOT NULL DEFAULT '{}',
    "status" TEXT NOT NULL DEFAULT 'active',

    CONSTRAINT "connectors_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "org_connectors" (
    "id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "organization_id" TEXT NOT NULL,
    "connector_key" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "config_override" JSONB,

    CONSTRAINT "org_connectors_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "connections" (
    "id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "user_id" TEXT,
    "organization_id" TEXT NOT NULL,
    "connector_key" TEXT NOT NULL,
    "identity" TEXT NOT NULL DEFAULT 'personal',
    "instance_key" TEXT,
    "status" TEXT NOT NULL DEFAULT 'enabled',
    "revoked_at" TIMESTAMP(3),

    CONSTRAINT "connections_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "connectors_key_key" ON "connectors"("key");

-- CreateIndex
CREATE UNIQUE INDEX "org_connectors_organization_id_connector_key_key" ON "org_connectors"("organization_id", "connector_key");

-- CreateIndex
CREATE INDEX "connections_user_id_organization_id_idx" ON "connections"("user_id", "organization_id");

-- CreateIndex
CREATE INDEX "connections_organization_id_idx" ON "connections"("organization_id");

-- CreateIndex
CREATE INDEX "connections_organization_id_connector_key_identity_idx" ON "connections"("organization_id", "connector_key", "identity");

-- CreateIndex
CREATE UNIQUE INDEX "connections_organization_id_connector_key_identity_user_id__key" ON "connections"("organization_id", "connector_key", "identity", "user_id", "instance_key");

-- AddForeignKey
ALTER TABLE "org_connectors" ADD CONSTRAINT "org_connectors_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "org_connectors" ADD CONSTRAINT "org_connectors_connector_key_fkey" FOREIGN KEY ("connector_key") REFERENCES "connectors"("key") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "connections" ADD CONSTRAINT "connections_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "connections" ADD CONSTRAINT "connections_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "connections" ADD CONSTRAINT "connections_connector_key_fkey" FOREIGN KEY ("connector_key") REFERENCES "connectors"("key") ON DELETE CASCADE ON UPDATE CASCADE;

