import { randomUUID } from 'node:crypto';

export const CONTROL_PLANE_ORGANIZATIONS_PATH = '/internal/control-plane/v1/organizations' as const;
export const SUPPORTED_PROVISIONING_CONTRACT_VERSIONS = ['1.0.0'] as const;

const FORBIDDEN_CONTENT_FIELDS = new Set([
  'files',
  'messages',
  'prompts',
  'runs',
  'content',
  'secrets',
  'credentials',
  'apiKey',
  'tokens',
]);

export interface ProvisioningWorkloadIdentity {
  subject: string;
  email?: string;
  emailVerified?: boolean;
  purpose?: string;
}

export type ProvisioningIdTokenVerifier = (input: {
  idToken: string;
  audience: string;
}) => Promise<ProvisioningWorkloadIdentity | null>;

export interface ProvisionOrganizationRequest {
  organizationId: string;
  slug: string;
  name: string;
  authorityEpoch: number;
  operationVersion: number;
  idempotencyKey: string;
}

export interface ProvisionedOrganizationRecord {
  organizationId: string;
  slug: string;
  name: string;
  authorityEpoch: number;
  operationVersion: number;
  idempotencyKey: string;
  status: 'provisioned';
  createdAt: string;
  updatedAt: string;
}

export interface ProvisioningStore {
  getOrganization(organizationId: string): ProvisionedOrganizationRecord | null;
  getByIdempotencyKey(idempotencyKey: string): ProvisionedOrganizationRecord | null;
  getAuthorityFence(): { authorityEpoch: number; operationVersion: number };
  saveOrganization(record: ProvisionedOrganizationRecord): void;
  advanceAuthorityFence(authorityEpoch: number, operationVersion: number): void;
}

export interface InMemoryProvisioningStore extends ProvisioningStore {
  listOrganizations(): ProvisionedOrganizationRecord[];
}

export function createInMemoryProvisioningStore(): InMemoryProvisioningStore {
  const organizations = new Map<string, ProvisionedOrganizationRecord>();
  const byIdempotencyKey = new Map<string, ProvisionedOrganizationRecord>();
  let fence = { authorityEpoch: 0, operationVersion: 0 };

  return {
    getOrganization(organizationId) {
      const record = organizations.get(organizationId);
      return record ? { ...record } : null;
    },
    getByIdempotencyKey(idempotencyKey) {
      const record = byIdempotencyKey.get(idempotencyKey);
      return record ? { ...record } : null;
    },
    getAuthorityFence() {
      return { ...fence };
    },
    saveOrganization(record) {
      const copy = { ...record };
      organizations.set(copy.organizationId, copy);
      byIdempotencyKey.set(copy.idempotencyKey, copy);
    },
    advanceAuthorityFence(authorityEpoch, operationVersion) {
      fence = { authorityEpoch, operationVersion };
    },
    listOrganizations() {
      return [...organizations.values()].map((record) => ({ ...record }));
    },
  };
}

export interface HttpLikeRequest {
  method: string;
  headers: Record<string, string | undefined>;
  body: unknown;
}

export interface HttpLikeResponse {
  status: number;
  body: Record<string, unknown>;
}

export type OrganizationProvisioningHandlerOptions =
  | { enabled: false }
  | {
      enabled: true;
      store: ProvisioningStore;
      audience: string;
      expectedSender: { subject: string; email?: string };
      verifyWorkloadIdentity: ProvisioningIdTokenVerifier;
      getInstallationMode: () => Promise<string | null>;
      supportedContractVersions?: readonly string[];
    };

function header(headers: Record<string, string | undefined>, name: string): string | undefined {
  const lower = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === lower) return value;
  }
  return undefined;
}

function bearerToken(authorization: string | undefined): string | null {
  if (typeof authorization !== 'string') return null;
  const match = /^Bearer\s+(\S+)$/i.exec(authorization.trim());
  return match?.[1] ?? null;
}

function errorResponse(
  status: number,
  requestId: string,
  code: string,
  message: string,
  compatibleVersions?: readonly string[],
): HttpLikeResponse {
  return {
    status,
    body: {
      error: {
        code,
        message,
        requestId,
        retryable: false,
        ...(compatibleVersions ? { compatibleVersions: [...compatibleVersions] } : {}),
      },
    },
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isSamePayload(
  existing: ProvisionedOrganizationRecord,
  request: ProvisionOrganizationRequest,
): boolean {
  return (
    existing.organizationId === request.organizationId &&
    existing.slug === request.slug &&
    existing.name === request.name
  );
}

export function createOrganizationProvisioningHandler(
  options: OrganizationProvisioningHandlerOptions,
) {
  return async function handleProvisionOrganization(
    req: HttpLikeRequest,
  ): Promise<HttpLikeResponse> {
    const requestIdHeader = header(req.headers, 'x-request-id')?.trim();
    const requestId = requestIdHeader || randomUUID();

    if (!options.enabled) {
      return errorResponse(
        404,
        requestId,
        'CONTROL_PLANE_API_DISABLED',
        'control-plane API is disabled',
      );
    }

    if (!requestIdHeader) {
      return errorResponse(400, requestId, 'REQUEST_ID_REQUIRED', 'X-Request-ID is required');
    }

    const supported = new Set(
      options.supportedContractVersions ?? SUPPORTED_PROVISIONING_CONTRACT_VERSIONS,
    );
    const contractVersion = header(req.headers, 'x-headways-contract-version')?.trim();
    if (!contractVersion || !supported.has(contractVersion)) {
      return errorResponse(
        400,
        requestId,
        'CONTRACT_VERSION_UNSUPPORTED',
        `control-plane contract ${contractVersion ?? '(missing)'} is not supported`,
        [...supported],
      );
    }

    const token = bearerToken(header(req.headers, 'authorization'));
    if (!token) {
      return errorResponse(401, requestId, 'UNAUTHORIZED', 'workload identity is not authorized');
    }

    let identity: ProvisioningWorkloadIdentity | null = null;
    try {
      identity = await options.verifyWorkloadIdentity({ idToken: token, audience: options.audience });
    } catch {
      identity = null;
    }

    const emailMatches =
      options.expectedSender.email === undefined ||
      (identity?.emailVerified === true &&
        identity.email?.trim().toLowerCase() === options.expectedSender.email.trim().toLowerCase());

    if (
      !identity ||
      identity.subject !== options.expectedSender.subject ||
      !emailMatches ||
      (identity.purpose !== undefined && identity.purpose !== 'provisioning')
    ) {
      return errorResponse(401, requestId, 'UNAUTHORIZED', 'workload identity is not authorized');
    }

    let mode: string | null;
    try {
      mode = await options.getInstallationMode();
    } catch {
      return errorResponse(
        503,
        requestId,
        'INSTALLATION_MODE_UNAVAILABLE',
        'installation mode could not be determined',
      );
    }
    if (mode === null) {
      return errorResponse(
        503,
        requestId,
        'INSTALLATION_MODE_UNAVAILABLE',
        'installation is not initialized',
      );
    }
    if (mode !== 'managed_shared') {
      return errorResponse(
        403,
        requestId,
        'INSTALLATION_MODE_FORBIDDEN',
        'organization provisioning is available only in managed_shared mode',
      );
    }

    if (!isPlainObject(req.body)) {
      return errorResponse(400, requestId, 'INVALID_REQUEST', 'request body must be an object');
    }

    for (const key of Object.keys(req.body)) {
      if (FORBIDDEN_CONTENT_FIELDS.has(key)) {
        return errorResponse(
          403,
          requestId,
          'CONTENT_ACCESS_FORBIDDEN',
          `provisioning route does not accept customer-content field "${key}"`,
        );
      }
    }

    const organizationId = req.body.organizationId;
    const slug = req.body.slug;
    const name = req.body.name;
    const authorityEpoch = req.body.authorityEpoch;
    const operationVersion = req.body.operationVersion;
    const idempotencyKey = req.body.idempotencyKey;

    if (
      typeof organizationId !== 'string' ||
      !organizationId.trim() ||
      typeof slug !== 'string' ||
      !slug.trim() ||
      typeof name !== 'string' ||
      !name.trim() ||
      typeof idempotencyKey !== 'string' ||
      !idempotencyKey.trim() ||
      !Number.isInteger(authorityEpoch) ||
      (authorityEpoch as number) < 1 ||
      !Number.isInteger(operationVersion) ||
      (operationVersion as number) < 1
    ) {
      return errorResponse(
        400,
        requestId,
        'INVALID_REQUEST',
        'organizationId, slug, name, idempotencyKey, positive authorityEpoch, and positive operationVersion are required',
      );
    }

    const payload: ProvisionOrganizationRequest = {
      organizationId: organizationId.trim(),
      slug: slug.trim(),
      name: name.trim(),
      authorityEpoch: authorityEpoch as number,
      operationVersion: operationVersion as number,
      idempotencyKey: idempotencyKey.trim(),
    };

    const existingByKey = options.store.getByIdempotencyKey(payload.idempotencyKey);
    if (existingByKey) {
      if (!isSamePayload(existingByKey, payload)) {
        return errorResponse(
          409,
          requestId,
          'IDEMPOTENCY_CONFLICT',
          'idempotencyKey was already used with a different organization payload',
        );
      }
      return {
        status: 200,
        body: {
          organizationId: existingByKey.organizationId,
          slug: existingByKey.slug,
          name: existingByKey.name,
          authorityEpoch: existingByKey.authorityEpoch,
          operationVersion: existingByKey.operationVersion,
          status: existingByKey.status,
          idempotent: true,
        },
      };
    }

    const fence = options.store.getAuthorityFence();
    if (payload.authorityEpoch < fence.authorityEpoch) {
      return errorResponse(
        409,
        requestId,
        'STALE_AUTHORITY_EPOCH',
        `authorityEpoch ${payload.authorityEpoch} is older than current fence ${fence.authorityEpoch}`,
      );
    }
    if (
      payload.authorityEpoch === fence.authorityEpoch &&
      payload.operationVersion <= fence.operationVersion
    ) {
      return errorResponse(
        409,
        requestId,
        'STALE_OPERATION_VERSION',
        `operationVersion ${payload.operationVersion} must be greater than current version ${fence.operationVersion}`,
      );
    }

    const now = new Date().toISOString();
    const record: ProvisionedOrganizationRecord = {
      organizationId: payload.organizationId,
      slug: payload.slug,
      name: payload.name,
      authorityEpoch: payload.authorityEpoch,
      operationVersion: payload.operationVersion,
      idempotencyKey: payload.idempotencyKey,
      status: 'provisioned',
      createdAt: now,
      updatedAt: now,
    };

    options.store.saveOrganization(record);
    options.store.advanceAuthorityFence(payload.authorityEpoch, payload.operationVersion);

    return {
      status: 201,
      body: {
        organizationId: record.organizationId,
        slug: record.slug,
        name: record.name,
        authorityEpoch: record.authorityEpoch,
        operationVersion: record.operationVersion,
        status: record.status,
        idempotent: false,
      },
    };
  };
}
