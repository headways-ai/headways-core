import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '../generated/prisma/index.js';
import {
  deleteOtelExportConfig,
  getOtelExportConfig,
  upsertOtelExportConfig,
} from './otel-config.js';
import {
  decryptWebhookEndpointSecret,
  WebhookCredentialConfigurationError,
} from './webhook-credentials.js';

const TEST_KEY = 'c'.repeat(64);
const originalKey = process.env.CREDENTIAL_ENCRYPTION_KEY;

afterAll(() => {
  if (originalKey === undefined) delete process.env.CREDENTIAL_ENCRYPTION_KEY;
  else process.env.CREDENTIAL_ENCRYPTION_KEY = originalKey;
});

beforeEach(() => {
  process.env.CREDENTIAL_ENCRYPTION_KEY = TEST_KEY;
});

type StoredRow = {
  id: string;
  organizationId: string;
  endpointUrl: string;
  headersEncrypted: string | null;
  enabled: boolean;
  sampleRate: number;
  createdAt: Date;
  updatedAt: Date;
};

function makeFakePrisma() {
  const rows = new Map<string, StoredRow>();
  const prisma = {
    otelExportConfig: {
      findUnique: vi.fn(async ({ where }: { where: { organizationId: string } }) => {
        return rows.get(where.organizationId) ?? null;
      }),
      upsert: vi.fn(
        async ({
          where,
          create,
          update,
        }: {
          where: { organizationId: string };
          create: Omit<StoredRow, 'id' | 'createdAt' | 'updatedAt'>;
          update: Partial<Omit<StoredRow, 'id' | 'organizationId' | 'createdAt' | 'updatedAt'>>;
        }) => {
          const existing = rows.get(where.organizationId);
          const now = new Date('2026-12-31T06:00:00.000Z');
          if (!existing) {
            const created: StoredRow = {
              id: `otel_${rows.size + 1}`,
              ...create,
              createdAt: now,
              updatedAt: now,
            };
            rows.set(where.organizationId, created);
            return created;
          }
          const updated: StoredRow = {
            ...existing,
            ...update,
            updatedAt: now,
          };
          rows.set(where.organizationId, updated);
          return updated;
        },
      ),
      deleteMany: vi.fn(async ({ where }: { where: { organizationId: string } }) => {
        const deleted = rows.delete(where.organizationId);
        return { count: deleted ? 1 : 0 };
      }),
    },
  } as unknown as PrismaClient;
  return { prisma, rows };
}

describe('otel-config store', () => {
  it('returns null when no config exists for the org', async () => {
    const { prisma } = makeFakePrisma();
    expect(await getOtelExportConfig(prisma, 'org-1')).toBeNull();
  });

  it('encrypts headers at rest and never returns plaintext values or ciphertext', async () => {
    const { prisma, rows } = makeFakePrisma();
    const saved = await upsertOtelExportConfig(prisma, 'org-1', {
      endpointUrl: 'https://otlp.example.com/v1/traces',
      headers: {
        'X-Api-Key': 'super-secret-value-1',
        Authorization: 'Bearer super-secret-token-2',
      },
      enabled: true,
      sampleRate: 0.25,
    });

    expect(saved).toMatchObject({
      organizationId: 'org-1',
      endpointUrl: 'https://otlp.example.com/v1/traces',
      enabled: true,
      sampleRate: 0.25,
      hasHeaders: true,
      headerKeys: ['Authorization', 'X-Api-Key'],
    });
    const serialized = JSON.stringify(saved);
    expect(serialized).not.toContain('super-secret-value-1');
    expect(serialized).not.toContain('super-secret-token-2');
    expect(serialized).not.toContain('headersEncrypted');

    const raw = rows.get('org-1');
    expect(raw?.headersEncrypted).toBeTruthy();
    expect(raw?.headersEncrypted).not.toContain('super-secret-value-1');
    expect(JSON.parse(decryptWebhookEndpointSecret(raw!.headersEncrypted!))).toEqual({
      'X-Api-Key': 'super-secret-value-1',
      Authorization: 'Bearer super-secret-token-2',
    });

    const fetched = await getOtelExportConfig(prisma, 'org-1');
    expect(fetched).toEqual(saved);
  });

  it('preserves existing headers when headers is omitted and clears them on null or empty object', async () => {
    const { prisma, rows } = makeFakePrisma();
    await upsertOtelExportConfig(prisma, 'org-1', {
      endpointUrl: 'https://otlp.example.com/v1/traces',
      headers: { Authorization: 'Bearer keep-me' },
    });
    const firstCipher = rows.get('org-1')?.headersEncrypted;

    const updated = await upsertOtelExportConfig(prisma, 'org-1', {
      endpointUrl: 'https://otlp2.example.com/v1/traces',
      enabled: false,
    });
    expect(updated.endpointUrl).toBe('https://otlp2.example.com/v1/traces');
    expect(updated.enabled).toBe(false);
    expect(updated.hasHeaders).toBe(true);
    expect(updated.headerKeys).toEqual(['Authorization']);
    expect(rows.get('org-1')?.headersEncrypted).toBe(firstCipher);

    const cleared = await upsertOtelExportConfig(prisma, 'org-1', {
      endpointUrl: 'https://otlp2.example.com/v1/traces',
      headers: null,
    });
    expect(cleared.hasHeaders).toBe(false);
    expect(cleared.headerKeys).toEqual([]);
    expect(rows.get('org-1')?.headersEncrypted).toBeNull();
  });

  it('works without CREDENTIAL_ENCRYPTION_KEY when no headers are stored', async () => {
    delete process.env.CREDENTIAL_ENCRYPTION_KEY;
    const { prisma } = makeFakePrisma();
    const saved = await upsertOtelExportConfig(prisma, 'org-1', {
      endpointUrl: 'https://otlp.example.com/v1/traces',
    });
    expect(saved.hasHeaders).toBe(false);
    expect(saved.headerKeys).toEqual([]);
    expect(await getOtelExportConfig(prisma, 'org-1')).toEqual(saved);
  });

  it('fails closed when storing headers without CREDENTIAL_ENCRYPTION_KEY', async () => {
    delete process.env.CREDENTIAL_ENCRYPTION_KEY;
    const { prisma } = makeFakePrisma();
    await expect(
      upsertOtelExportConfig(prisma, 'org-1', {
        endpointUrl: 'https://otlp.example.com/v1/traces',
        headers: { Authorization: 'Bearer secret' },
      }),
    ).rejects.toBeInstanceOf(WebhookCredentialConfigurationError);
  });

  it('isolates tenants and returns false when deleting a missing config', async () => {
    const { prisma } = makeFakePrisma();
    await upsertOtelExportConfig(prisma, 'org-a', {
      endpointUrl: 'https://a.example.com/v1/traces',
    });
    expect(await getOtelExportConfig(prisma, 'org-b')).toBeNull();
    expect(await deleteOtelExportConfig(prisma, 'org-b')).toBe(false);
    expect(await getOtelExportConfig(prisma, 'org-a')).not.toBeNull();
    expect(await deleteOtelExportConfig(prisma, 'org-a')).toBe(true);
    expect(await deleteOtelExportConfig(prisma, 'org-a')).toBe(false);
  });
});
