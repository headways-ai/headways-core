import { randomUUID } from 'node:crypto';
import { OAuth2Client } from 'google-auth-library';
import type { Context, MiddlewareHandler } from 'hono';
import type { ControlPlaneApiSender } from './config.js';

export const SUPPORTED_CONTROL_PLANE_CONTRACT_VERSIONS = ['1.0.0'] as const;

export type ControlPlaneWorkloadIdentity = {
  subject: string;
  email?: string;
  emailVerified?: boolean;
};

export type ControlPlaneIdTokenVerifier = (input: {
  idToken: string;
  audience: string;
}) => Promise<ControlPlaneWorkloadIdentity | null>;

export type ControlPlaneErrorStatus = 400 | 401 | 403 | 404 | 409 | 501 | 503;

export type ControlPlaneAuthOptions = {
  audience: string;
  expectedSender: ControlPlaneApiSender;
  verifyWorkloadIdentity: ControlPlaneIdTokenVerifier;
  getInstallationMode: () => Promise<string | null>;
  supportedContractVersions?: readonly string[];
};

type GoogleIdTokenPayload = {
  sub?: unknown;
  email?: unknown;
  email_verified?: unknown;
};

export function controlPlaneWorkloadIdentityFromGooglePayload(
  payload: GoogleIdTokenPayload | null | undefined,
): ControlPlaneWorkloadIdentity | null {
  if (!payload) return null;
  const subject = payload.sub;
  if (typeof subject !== 'string' || subject.length === 0) return null;
  if (
    typeof payload.email === 'string' &&
    payload.email.length > 0 &&
    payload.email_verified === true
  ) {
    return { subject, email: payload.email, emailVerified: true };
  }
  return { subject };
}

export async function verifyGoogleControlPlaneIdToken(input: {
  idToken: string;
  audience: string;
}): Promise<ControlPlaneWorkloadIdentity | null> {
  try {
    const client = new OAuth2Client();
    const ticket = await client.verifyIdToken({
      idToken: input.idToken,
      audience: input.audience,
    });
    return controlPlaneWorkloadIdentityFromGooglePayload(ticket.getPayload());
  } catch {
    return null;
  }
}

function errorBody(
  requestId: string,
  code: string,
  message: string,
  compatibleVersions?: readonly string[],
) {
  return {
    error: {
      code,
      message,
      requestId,
      retryable: false,
      ...(compatibleVersions ? { compatibleVersions: [...compatibleVersions] } : {}),
    },
  };
}

export function controlPlaneRequestId(c: Context): string {
  return c.req.header('x-request-id')?.trim() || randomUUID();
}

export function controlPlaneErrorResponse(
  c: Context,
  status: ControlPlaneErrorStatus,
  code: string,
  message: string,
  compatibleVersions?: readonly string[],
) {
  return c.json(errorBody(controlPlaneRequestId(c), code, message, compatibleVersions), status);
}

function bearerToken(authorization: string | undefined): string | null {
  if (typeof authorization !== 'string') return null;
  const match = /^Bearer\s+(\S+)$/i.exec(authorization.trim());
  return match?.[1] ?? null;
}

class ControlPlaneAuthConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ControlPlaneAuthConfigurationError';
  }
}

function validateSender(sender: ControlPlaneApiSender): ControlPlaneApiSender {
  if (
    typeof sender !== 'object' ||
    sender === null ||
    typeof sender.subject !== 'string' ||
    sender.subject.trim().length === 0 ||
    sender.subject !== sender.subject.trim()
  ) {
    throw new ControlPlaneAuthConfigurationError(
      'an explicit verified workload subject is required; an email is never sufficient',
    );
  }
  if (
    sender.email !== undefined &&
    (typeof sender.email !== 'string' || sender.email.trim().length === 0)
  ) {
    throw new ControlPlaneAuthConfigurationError('the optional workload email is invalid');
  }
  return {
    subject: sender.subject,
    ...(sender.email === undefined ? {} : { email: sender.email.trim().toLowerCase() }),
  };
}

function senderMatches(
  identity: ControlPlaneWorkloadIdentity,
  expected: ControlPlaneApiSender,
): boolean {
  if (identity.subject !== expected.subject) return false;
  if (expected.email === undefined) return true;
  if (identity.emailVerified !== true) return false;
  if (typeof identity.email !== 'string') return false;
  return identity.email.trim().toLowerCase() === expected.email;
}

export function createControlPlaneAuth(options: ControlPlaneAuthOptions): MiddlewareHandler {
  if (
    typeof options.audience !== 'string' ||
    options.audience.trim().length === 0 ||
    options.audience !== options.audience.trim()
  ) {
    throw new ControlPlaneAuthConfigurationError(
      'an explicit control-plane receiver audience is required',
    );
  }
  const audience = options.audience;
  const expectedSender = validateSender(options.expectedSender);
  if (typeof options.verifyWorkloadIdentity !== 'function') {
    throw new ControlPlaneAuthConfigurationError('a workload identity verifier is required');
  }
  if (typeof options.getInstallationMode !== 'function') {
    throw new ControlPlaneAuthConfigurationError('an installation mode source is required');
  }
  const supported = new Set(
    options.supportedContractVersions ?? SUPPORTED_CONTROL_PLANE_CONTRACT_VERSIONS,
  );
  if (supported.size === 0) {
    throw new ControlPlaneAuthConfigurationError(
      'at least one control-plane contract version is required',
    );
  }

  return async (c, next) => {
    const requestIdHeader = c.req.header('x-request-id')?.trim();
    const requestId = requestIdHeader || randomUUID();
    if (!requestIdHeader) {
      return c.json(errorBody(requestId, 'REQUEST_ID_REQUIRED', 'X-Request-ID is required'), 400);
    }

    const contractVersion = c.req.header('x-headways-contract-version')?.trim();
    if (!contractVersion || !supported.has(contractVersion)) {
      return c.json(
        errorBody(
          requestId,
          'CONTRACT_VERSION_UNSUPPORTED',
          `control-plane contract ${contractVersion ?? '(missing)'} is not supported`,
          [...supported],
        ),
        400,
      );
    }

    const idToken = bearerToken(c.req.header('authorization'));
    if (!idToken) {
      return c.json(
        errorBody(requestId, 'UNAUTHORIZED', 'workload identity is not authorized'),
        401,
      );
    }

    let identity: ControlPlaneWorkloadIdentity | null;
    try {
      identity = await options.verifyWorkloadIdentity({ idToken, audience });
    } catch {
      identity = null;
    }
    if (
      !identity ||
      typeof identity.subject !== 'string' ||
      identity.subject.length === 0 ||
      !senderMatches(identity, expectedSender)
    ) {
      return c.json(
        errorBody(requestId, 'UNAUTHORIZED', 'workload identity is not authorized'),
        401,
      );
    }

    let mode: string | null;
    try {
      mode = await options.getInstallationMode();
    } catch {
      return c.json(
        errorBody(
          requestId,
          'INSTALLATION_MODE_UNAVAILABLE',
          'installation mode could not be determined',
        ),
        503,
      );
    }
    if (mode === null) {
      return c.json(
        errorBody(requestId, 'INSTALLATION_MODE_UNAVAILABLE', 'installation is not initialized'),
        503,
      );
    }
    if (mode !== 'managed_shared') {
      return c.json(
        errorBody(
          requestId,
          'INSTALLATION_MODE_FORBIDDEN',
          'capabilities are available only in managed_shared mode',
        ),
        403,
      );
    }

    await next();
  };
}
