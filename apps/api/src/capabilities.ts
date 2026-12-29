import { Hono } from 'hono';
import type { ControlPlaneApiSender } from './config.js';
import {
  controlPlaneErrorResponse,
  createControlPlaneAuth,
  SUPPORTED_CONTROL_PLANE_CONTRACT_VERSIONS,
  type ControlPlaneIdTokenVerifier,
} from './control-plane-auth.js';

export const CONTROL_PLANE_BASE_PATH = '/internal/control-plane/v1' as const;
export const CAPABILITIES_PATH = '/capabilities' as const;

export type CapabilitiesInstallation = {
  id: string;
  mode: string;
  releaseVersion: string;
  schemaVersion: string;
  archiveFormatVersion: string;
};

export type CapabilitiesReader = {
  readInstallation(): Promise<CapabilitiesInstallation | null>;
  countActiveOrganizations(): Promise<number>;
};

export type CapabilitiesPrisma = {
  installation: {
    findFirst(args: {
      select: {
        id: true;
        mode: true;
        releaseVersion: true;
        schemaVersion: true;
        archiveFormatVersion: true;
      };
    }): Promise<CapabilitiesInstallation | null>;
  };
  organization: {
    count(args: { where: { deletedAt: null } }): Promise<number>;
  };
};

export function createPrismaCapabilitiesReader(prisma: CapabilitiesPrisma): CapabilitiesReader {
  return {
    readInstallation() {
      return prisma.installation.findFirst({
        select: {
          id: true,
          mode: true,
          releaseVersion: true,
          schemaVersion: true,
          archiveFormatVersion: true,
        },
      });
    },
    countActiveOrganizations() {
      return prisma.organization.count({ where: { deletedAt: null } });
    },
  };
}

export type ControlPlaneRoutesOptions =
  | { enabled: false }
  | {
      enabled: true;
      reader: CapabilitiesReader;
      organizationLimit: number;
      audience: string;
      expectedSender: ControlPlaneApiSender;
      verifyWorkloadIdentity: ControlPlaneIdTokenVerifier;
    };

export function createControlPlaneRoutes(options: ControlPlaneRoutesOptions): Hono {
  const routes = new Hono();

  if (!options.enabled) {
    routes.use('*', async (c) =>
      controlPlaneErrorResponse(
        c,
        404,
        'CONTROL_PLANE_API_DISABLED',
        'control-plane API is disabled',
      ),
    );
    return routes;
  }

  if (!Number.isInteger(options.organizationLimit) || options.organizationLimit < 1) {
    throw new Error('the control-plane organization limit must be a positive integer');
  }

  routes.use(
    '*',
    createControlPlaneAuth({
      audience: options.audience,
      expectedSender: options.expectedSender,
      verifyWorkloadIdentity: options.verifyWorkloadIdentity,
      getInstallationMode: async () => (await options.reader.readInstallation())?.mode ?? null,
    }),
  );

  routes.get(CAPABILITIES_PATH, async (c) => {
    try {
      const [installation, organizationCount] = await Promise.all([
        options.reader.readInstallation(),
        options.reader.countActiveOrganizations(),
      ]);
      if (!installation) {
        return controlPlaneErrorResponse(
          c,
          503,
          'INSTALLATION_MODE_UNAVAILABLE',
          'installation is not initialized',
        );
      }
      if (installation.mode !== 'managed_shared') {
        return controlPlaneErrorResponse(
          c,
          403,
          'INSTALLATION_MODE_FORBIDDEN',
          'capabilities are available only in managed_shared mode',
        );
      }
      return c.json({
        installationId: installation.id,
        mode: installation.mode,
        coreVersion: installation.releaseVersion,
        schemaVersion: installation.schemaVersion,
        contractVersions: [...SUPPORTED_CONTROL_PLANE_CONTRACT_VERSIONS],
        archiveFormatVersions: [installation.archiveFormatVersion],
        capacity: {
          organizationLimit: options.organizationLimit,
          organizationCount,
          acceptingPlacements: organizationCount < options.organizationLimit,
        },
        health: 'ready' as const,
      });
    } catch {
      return controlPlaneErrorResponse(
        c,
        503,
        'CAPABILITIES_UNAVAILABLE',
        'capabilities could not be read',
      );
    }
  });

  return routes;
}
