import { readdirSync, readFileSync } from 'node:fs';
import { Hono } from 'hono';
import { describe, expect, it, vi } from 'vitest';
import {
  CAPABILITIES_PATH,
  CONTROL_PLANE_BASE_PATH,
  createControlPlaneRoutes,
  createPrismaCapabilitiesReader,
  type CapabilitiesInstallation,
  type CapabilitiesPrisma,
  type CapabilitiesReader,
} from '../src/capabilities.js';
import type { ControlPlaneIdTokenVerifier } from '../src/control-plane-auth.js';

const audience = 'https://core-api.example.test/internal/control-plane/v1';
const sender = { subject: 'synthetic-control-plane-provisioner' };
const installation: CapabilitiesInstallation = {
  id: '6b9b60a2-b27d-4d37-a2ae-c2eff81f08e3',
  mode: 'managed_shared',
  releaseVersion: '1.0.0',
  schemaVersion: '2026.09.0',
  archiveFormatVersion: '1.0.0',
};
const validHeaders = {
  'x-request-id': 'req-capabilities-test',
  'x-headways-contract-version': '1.0.0',
  authorization: 'Bearer synthetic-control-plane-token',
};

function mount(routes: Hono): Hono {
  const app = new Hono();
  app.route(CONTROL_PLANE_BASE_PATH, routes);
  return app;
}

function makeReader(overrides: Partial<CapabilitiesReader> = {}): CapabilitiesReader {
  return {
    readInstallation: async () => installation,
    countActiveOrganizations: async () => 2,
    ...overrides,
  };
}

function enabledRoutes(
  reader: CapabilitiesReader,
  options: {
    organizationLimit?: number;
    verifyWorkloadIdentity?: ControlPlaneIdTokenVerifier;
  } = {},
) {
  return createControlPlaneRoutes({
    enabled: true,
    reader,
    organizationLimit: options.organizationLimit ?? 2,
    audience,
    expectedSender: sender,
    verifyWorkloadIdentity:
      options.verifyWorkloadIdentity ?? (async () => ({ subject: sender.subject })),
  });
}

describe('control-plane capabilities route', () => {
  it('is disabled by default-shaped options and returns a contract error without reading or verifying', async () => {
    const reader = makeReader();
    const verifyWorkloadIdentity = vi.fn(async () => ({ subject: sender.subject }));
    const app = mount(
      createControlPlaneRoutes({
        enabled: false,
      }),
    );
    const res = await app.request(`${CONTROL_PLANE_BASE_PATH}${CAPABILITIES_PATH}`);
    expect(res.status).toBe(404);
    const body = await res.json();
    expect(body.error).toMatchObject({
      code: 'CONTROL_PLANE_API_DISABLED',
      message: 'control-plane API is disabled',
      retryable: false,
    });
    expect(typeof body.error.requestId).toBe('string');
    expect(reader.readInstallation).toBeTypeOf('function');
    expect(verifyWorkloadIdentity).not.toHaveBeenCalled();
  });

  it('returns only the pinned capabilities fields from installation metadata and the active count', async () => {
    const row = {
      ...installation,
      customerContent: 'content-sentinel',
    } as CapabilitiesInstallation;
    const app = mount(
      enabledRoutes(
        makeReader({
          readInstallation: async () => row,
          countActiveOrganizations: async () => 2,
        }),
        { organizationLimit: 2 },
      ),
    );
    const res = await app.request(`${CONTROL_PLANE_BASE_PATH}${CAPABILITIES_PATH}`, {
      headers: validHeaders,
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({
      installationId: installation.id,
      mode: 'managed_shared',
      coreVersion: '1.0.0',
      schemaVersion: '2026.09.0',
      contractVersions: ['1.0.0'],
      archiveFormatVersions: ['1.0.0'],
      capacity: { organizationLimit: 2, organizationCount: 2, acceptingPlacements: false },
      health: 'ready',
    });
    expect(Object.keys(body).sort()).toEqual(
      [
        'installationId',
        'mode',
        'coreVersion',
        'schemaVersion',
        'contractVersions',
        'archiveFormatVersions',
        'capacity',
        'health',
      ].sort(),
    );
    expect(JSON.stringify(body)).not.toContain('content-sentinel');
  });

  it('accepts placements only while the active organization count is below the limit', async () => {
    const app = mount(
      enabledRoutes(makeReader({ countActiveOrganizations: async () => 1 }), {
        organizationLimit: 2,
      }),
    );
    const res = await app.request(`${CONTROL_PLANE_BASE_PATH}${CAPABILITIES_PATH}`, {
      headers: validHeaders,
    });
    expect(res.status).toBe(200);
    expect((await res.json()).capacity).toEqual({
      organizationLimit: 2,
      organizationCount: 1,
      acceptingPlacements: true,
    });
  });

  it('reads only installation metadata columns and counts non-deleted organizations', async () => {
    const calls: unknown[] = [];
    const prisma = {
      installation: {
        findFirst: async (args: unknown) => {
          calls.push(args);
          return installation;
        },
      },
      organization: {
        count: async (args: unknown) => {
          calls.push(args);
          return 3;
        },
      },
    } as unknown as CapabilitiesPrisma;
    const reader = createPrismaCapabilitiesReader(prisma);
    await expect(reader.readInstallation()).resolves.toEqual(installation);
    await expect(reader.countActiveOrganizations()).resolves.toBe(3);
    expect(calls[0]).toEqual({
      select: {
        id: true,
        mode: true,
        releaseVersion: true,
        schemaVersion: true,
        archiveFormatVersion: true,
      },
    });
    expect(calls[1]).toEqual({ where: { deletedAt: null } });
  });

  it('fails closed when the installation is missing or its mode is not managed_shared', async () => {
    const missing = mount(enabledRoutes(makeReader({ readInstallation: async () => null })));
    const missingRes = await missing.request(`${CONTROL_PLANE_BASE_PATH}${CAPABILITIES_PATH}`, {
      headers: validHeaders,
    });
    expect(missingRes.status).toBe(503);
    expect((await missingRes.json()).error.code).toBe('INSTALLATION_MODE_UNAVAILABLE');

    for (const mode of ['self_hosted', 'managed_dedicated']) {
      const app = mount(
        enabledRoutes(makeReader({ readInstallation: async () => ({ ...installation, mode }) })),
      );
      const res = await app.request(`${CONTROL_PLANE_BASE_PATH}${CAPABILITIES_PATH}`, {
        headers: validHeaders,
      });
      expect(res.status).toBe(403);
      expect((await res.json()).error.code).toBe('INSTALLATION_MODE_FORBIDDEN');
    }
  });

  it('fails closed when the installation disappears after authentication', async () => {
    let reads = 0;
    const app = mount(
      enabledRoutes(
        makeReader({
          readInstallation: async () => {
            reads += 1;
            return reads === 1 ? installation : null;
          },
        }),
      ),
    );
    const res = await app.request(`${CONTROL_PLANE_BASE_PATH}${CAPABILITIES_PATH}`, {
      headers: validHeaders,
    });
    expect(res.status).toBe(503);
    expect((await res.json()).error.code).toBe('INSTALLATION_MODE_UNAVAILABLE');
    expect(reads).toBe(2);
  });

  it('reports an unreadable installation mode or capability read as unavailable', async () => {
    const modeFailure = mount(
      enabledRoutes(
        makeReader({
          readInstallation: async () => {
            throw new Error('database-secret-sentinel');
          },
        }),
      ),
    );
    const modeFailureRes = await modeFailure.request(
      `${CONTROL_PLANE_BASE_PATH}${CAPABILITIES_PATH}`,
      { headers: validHeaders },
    );
    expect(modeFailureRes.status).toBe(503);
    const modeText = await modeFailureRes.text();
    expect(modeText).not.toContain('database-secret-sentinel');
    expect(JSON.parse(modeText).error.code).toBe('INSTALLATION_MODE_UNAVAILABLE');

    const readFailure = mount(
      enabledRoutes(
        makeReader({
          countActiveOrganizations: async () => {
            throw new Error('count-secret-sentinel');
          },
        }),
      ),
    );
    const readFailureRes = await readFailure.request(
      `${CONTROL_PLANE_BASE_PATH}${CAPABILITIES_PATH}`,
      { headers: validHeaders },
    );
    expect(readFailureRes.status).toBe(503);
    expect((await readFailureRes.json()).error.code).toBe('CAPABILITIES_UNAVAILABLE');
  });

  it('returns 401 when the injected verifier does not authorize the workload', async () => {
    const app = mount(
      enabledRoutes(makeReader(), {
        verifyWorkloadIdentity: async () => ({
          subject: 'synthetic-hosted-identity-sender',
          email: 'control-plane-provisioner@example.test',
          emailVerified: true,
        }),
      }),
    );
    const res = await app.request(`${CONTROL_PLANE_BASE_PATH}${CAPABILITIES_PATH}`, {
      headers: validHeaders,
    });
    expect(res.status).toBe(401);
    expect((await res.json()).error.code).toBe('UNAUTHORIZED');
  });

  it('keeps the API source read-only and free of shared-token or provisioning routes', () => {
    const sourceDirectory = new URL('../src/', import.meta.url);
    const sharedTokenEnv = ['CONTROL_PLANE', 'SERVICE', 'TOKEN'].join('_');
    const files = readdirSync(sourceDirectory).filter((file) => file.endsWith('.ts'));
    const sources = files.map((file) => readFileSync(new URL(file, sourceDirectory), 'utf8'));
    const combined = sources.join('\n');
    expect(combined).not.toContain(sharedTokenEnv);
    expect(combined).not.toMatch(
      /\.(?:create|createMany|update|updateMany|upsert|delete|deleteMany)\s*\(/,
    );
    expect(combined).not.toMatch(/\$executeRaw|\$transaction/);
    expect(combined).not.toMatch(/\.(?:put|post|delete|patch)\s*\(/);
    expect(combined).not.toMatch(/@headways\/auth|identity-adapter|identityAdapter/);
    expect(combined).not.toMatch(/['"`]\/(?:organizations|operations|configuration)/);
  });
});
