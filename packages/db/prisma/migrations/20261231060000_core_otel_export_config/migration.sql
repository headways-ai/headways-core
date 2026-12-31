-- Core OTel export configuration: per-organization OTLP destination and
-- AES-256-GCM encrypted headers.
-- CreateTable
CREATE TABLE "otel_export_configs" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "endpoint_url" TEXT NOT NULL,
    "headers_encrypted" TEXT,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "sample_rate" DOUBLE PRECISION NOT NULL DEFAULT 1.0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "otel_export_configs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "otel_export_configs_organization_id_key" ON "otel_export_configs"("organization_id");

-- AddForeignKey
ALTER TABLE "otel_export_configs" ADD CONSTRAINT "otel_export_configs_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
