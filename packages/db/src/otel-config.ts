/**
 * Tenant-scoped OTel export configuration store.
 *
 * Authentication headers are encrypted at rest via the shared AES-256-GCM
 * helper in `webhook-credentials.ts` (`CREDENTIAL_ENCRYPTION_KEY`). Public
 * projections never expose decrypted header values or ciphertext — only
 * `hasHeaders` and sorted `headerKeys`.
 */
import type { PrismaClient } from '../generated/prisma/index.js';
import {
  decryptWebhookEndpointSecret,
  encryptWebhookEndpointSecret,
  WebhookCredentialConfigurationError,
} from './webhook-credentials.js';

export { WebhookCredentialConfigurationError };

export type OtelExportConfigPublic = {
  id: string;
  organizationId: string;
  endpointUrl: string;
  enabled: boolean;
  sampleRate: number;
  hasHeaders: boolean;
  headerKeys: string[];
  createdAt: Date;
  updatedAt: Date;
};

export type UpsertOtelExportConfigInput = {
  endpointUrl: string;
  headers?: Record<string, string> | null;
  enabled?: boolean;
  sampleRate?: number;
};

const OTEL_CONFIG_SELECT = {
  id: true,
  organizationId: true,
  endpointUrl: true,
  headersEncrypted: true,
  enabled: true,
  sampleRate: true,
  createdAt: true,
  updatedAt: true,
} as const;

type OtelConfigRow = {
  id: string;
  organizationId: string;
  endpointUrl: string;
  headersEncrypted: string | null;
  enabled: boolean;
  sampleRate: number;
  createdAt: Date;
  updatedAt: Date;
};

function extractHeaderKeys(headersEncrypted: string | null): string[] {
  if (!headersEncrypted) return [];
  const plaintext = decryptWebhookEndpointSecret(headersEncrypted);
  const parsed: unknown = JSON.parse(plaintext);
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return [];
  return Object.keys(parsed as Record<string, unknown>).sort();
}

function toPublicConfig(row: OtelConfigRow): OtelExportConfigPublic {
  const headerKeys = extractHeaderKeys(row.headersEncrypted);
  return {
    id: row.id,
    organizationId: row.organizationId,
    endpointUrl: row.endpointUrl,
    enabled: row.enabled,
    sampleRate: row.sampleRate,
    hasHeaders: headerKeys.length > 0,
    headerKeys,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function encryptHeaders(headers: Record<string, string> | null): string | null {
  if (headers === null) return null;
  const entries = Object.entries(headers);
  if (entries.length === 0) return null;
  return encryptWebhookEndpointSecret(JSON.stringify(Object.fromEntries(entries)));
}

export async function getOtelExportConfig(
  prisma: PrismaClient,
  orgId: string,
): Promise<OtelExportConfigPublic | null> {
  const row = await prisma.otelExportConfig.findUnique({
    where: { organizationId: orgId },
    select: OTEL_CONFIG_SELECT,
  });
  return row ? toPublicConfig(row) : null;
}

export async function upsertOtelExportConfig(
  prisma: PrismaClient,
  orgId: string,
  input: UpsertOtelExportConfigInput,
): Promise<OtelExportConfigPublic> {
  const encrypted =
    input.headers === undefined ? undefined : encryptHeaders(input.headers);
  const row = await prisma.otelExportConfig.upsert({
    where: { organizationId: orgId },
    create: {
      organizationId: orgId,
      endpointUrl: input.endpointUrl,
      headersEncrypted: encrypted ?? null,
      enabled: input.enabled ?? true,
      sampleRate: input.sampleRate ?? 1.0,
    },
    update: {
      endpointUrl: input.endpointUrl,
      ...(encrypted !== undefined ? { headersEncrypted: encrypted } : {}),
      ...(input.enabled !== undefined ? { enabled: input.enabled } : {}),
      ...(input.sampleRate !== undefined ? { sampleRate: input.sampleRate } : {}),
    },
    select: OTEL_CONFIG_SELECT,
  });
  return toPublicConfig(row);
}

export async function deleteOtelExportConfig(
  prisma: PrismaClient,
  orgId: string,
): Promise<boolean> {
  const result = await prisma.otelExportConfig.deleteMany({
    where: { organizationId: orgId },
  });
  return result.count > 0;
}
