import { KeyObject, createPublicKey, sign as signBytes, verify as verifyBytes } from 'node:crypto';
import {
  ReleaseManifestError,
  assertRolloutOrder,
  canonicalJson,
  digestManifest,
  parseReleaseManifest,
  releaseManifestSignaturePayload,
  type ReleaseContracts,
  type ReleaseManifest,
  type ReleaseSignature,
  type SignedReleaseManifest,
} from './schema';

export type TrustedKeys = Record<string, string | Buffer | KeyObject>;

export type VerificationIssue = {
  code: string;
  path?: string;
  message: string;
};

export type VerificationResult = {
  ok: boolean;
  errors: VerificationIssue[];
};

export type CompatibilityEnvironment = {
  releaseVersion: string;
  contracts: ReleaseContracts;
};

function issue(error: unknown): VerificationIssue {
  if (error instanceof ReleaseManifestError) {
    return { code: error.code, path: error.path, message: error.message };
  }
  return {
    code: 'INVALID_MANIFEST',
    message: error instanceof Error ? error.message : String(error),
  };
}

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function compareNumericVersions(left: string, right: string): number {
  const leftParts = left.split('-')[0]?.split('.').map(Number) ?? [];
  const rightParts = right.split('-')[0]?.split('.').map(Number) ?? [];
  const length = Math.max(leftParts.length, rightParts.length);
  for (let index = 0; index < length; index += 1) {
    const leftPart = leftParts[index] ?? 0;
    const rightPart = rightParts[index] ?? 0;
    if (leftPart !== rightPart) return leftPart < rightPart ? -1 : 1;
  }
  return 0;
}

function major(version: string): number | undefined {
  const value = Number(version.split('.')[0]);
  return Number.isInteger(value) ? value : undefined;
}

export function signReleaseManifest(
  manifestInput: ReleaseManifest,
  privateKey: string | Buffer | KeyObject,
  keyId: string,
): SignedReleaseManifest {
  const manifest = parseReleaseManifest(manifestInput);
  if (!keyId.trim()) {
    throw new ReleaseManifestError('INVALID_VALUE', 'signature.keyId', 'keyId is required');
  }
  const digest = digestManifest(manifest);
  const value = signBytes(
    null,
    releaseManifestSignaturePayload(manifest, digest),
    privateKey,
  ).toString('base64');
  return {
    manifest,
    digest,
    signature: { algorithm: 'ed25519', keyId, value },
  };
}

export function verifyReleaseManifestSignature(
  manifestInput: ReleaseManifest,
  signatureInput: unknown,
  trustedKeys: TrustedKeys,
): VerificationResult {
  let manifest: ReleaseManifest;
  try {
    manifest = parseReleaseManifest(manifestInput);
  } catch (error) {
    return { ok: false, errors: [issue(error)] };
  }
  const signature = record(signatureInput);
  if (!signature) {
    return {
      ok: false,
      errors: [{ code: 'SIGNATURE_INVALID', path: 'signature', message: 'signature is required' }],
    };
  }
  if (signature.algorithm !== 'ed25519') {
    return {
      ok: false,
      errors: [
        {
          code: 'SIGNATURE_ALGORITHM_UNSUPPORTED',
          path: 'signature.algorithm',
          message: 'only Ed25519 release signatures are supported',
        },
      ],
    };
  }
  if (typeof signature.keyId !== 'string' || !signature.keyId.trim()) {
    return {
      ok: false,
      errors: [
        { code: 'SIGNATURE_INVALID', path: 'signature.keyId', message: 'keyId is required' },
      ],
    };
  }
  const trustedKey = trustedKeys[signature.keyId];
  if (!trustedKey) {
    return {
      ok: false,
      errors: [
        {
          code: 'UNTRUSTED_SIGNING_KEY',
          path: 'signature.keyId',
          message: `no trusted key is registered for ${signature.keyId}`,
        },
      ],
    };
  }
  if (typeof signature.value !== 'string' || signature.value.length === 0) {
    return {
      ok: false,
      errors: [
        { code: 'SIGNATURE_INVALID', path: 'signature.value', message: 'signature is required' },
      ],
    };
  }
  try {
    const publicKey = trustedKey instanceof KeyObject ? trustedKey : createPublicKey(trustedKey);
    const valid = verifyBytes(
      null,
      releaseManifestSignaturePayload(manifest),
      publicKey,
      Buffer.from(signature.value, 'base64'),
    );
    return valid
      ? { ok: true, errors: [] }
      : {
          ok: false,
          errors: [
            {
              code: 'SIGNATURE_INVALID',
              path: 'signature.value',
              message: 'signature does not match the canonical manifest',
            },
          ],
        };
  } catch (error) {
    return {
      ok: false,
      errors: [
        {
          code: 'UNTRUSTED_SIGNING_KEY',
          path: 'signature.keyId',
          message: error instanceof Error ? error.message : 'signing key is invalid',
        },
      ],
    };
  }
}

export function verifyReleaseDigest(
  manifestInput: ReleaseManifest,
  digest: string,
): VerificationResult {
  let manifest: ReleaseManifest;
  try {
    manifest = parseReleaseManifest(manifestInput);
  } catch (error) {
    return { ok: false, errors: [issue(error)] };
  }
  if (digest !== digestManifest(manifest)) {
    return {
      ok: false,
      errors: [
        {
          code: 'DIGEST_MISMATCH',
          path: 'digest',
          message: 'release digest does not match the canonical manifest',
        },
      ],
    };
  }
  return { ok: true, errors: [] };
}

export function verifyRolloutOrder(rollout: readonly string[]): boolean {
  try {
    assertRolloutOrder(rollout);
    return true;
  } catch {
    return false;
  }
}

export function verifyEnvironmentCompatibility(
  manifestInput: ReleaseManifest,
  environment: CompatibilityEnvironment,
): VerificationResult {
  let manifest: ReleaseManifest;
  try {
    manifest = parseReleaseManifest(manifestInput);
  } catch (error) {
    return { ok: false, errors: [issue(error)] };
  }
  const errors: VerificationIssue[] = [];
  const names = ['schema', 'deployment', 'controlPlane', 'extensionApi', 'archive'] as const;
  for (const name of names) {
    const current = environment.contracts?.[name];
    const candidate = manifest.contracts[name];
    if (typeof current !== 'string' || current.length === 0) {
      errors.push({
        code: 'CONTRACT_VERSION_INCOMPATIBLE',
        path: `environment.contracts.${name}`,
        message: 'the current environment contract version is required',
      });
      continue;
    }
    const currentMajor = major(current);
    const candidateMajor = major(candidate);
    if (currentMajor === undefined || candidateMajor === undefined) {
      errors.push({
        code: 'CONTRACT_VERSION_INCOMPATIBLE',
        path: `environment.contracts.${name}`,
        message: `invalid contract version: ${current}`,
      });
      continue;
    }
    if (currentMajor !== candidateMajor) {
      errors.push({
        code: 'CONTRACT_MAJOR_MISMATCH',
        path: `environment.contracts.${name}`,
        message: `current contract ${current} has major ${currentMajor}; candidate ${candidate} has major ${candidateMajor}`,
      });
    } else if (compareNumericVersions(current, candidate) > 0) {
      errors.push({
        code: 'CONTRACT_VERSION_INCOMPATIBLE',
        path: `environment.contracts.${name}`,
        message: `current contract ${current} is newer than candidate ${candidate}`,
      });
    }
  }

  if (
    environment.releaseVersion !== manifest.release.version &&
    !manifest.recovery.rollbackCompatible.includes(environment.releaseVersion)
  ) {
    errors.push({
      code: 'CURRENT_RELEASE_NOT_ROLLBACK_COMPATIBLE',
      path: 'recovery.rollbackCompatible',
      message: `current release ${environment.releaseVersion} cannot be rolled back to from ${manifest.release.version}`,
    });
  }

  return { ok: errors.length === 0, errors };
}

export function verifyReleaseManifest(
  signedInput: unknown,
  options: { trustedKeys: TrustedKeys; environment?: CompatibilityEnvironment },
): VerificationResult {
  const errors: VerificationIssue[] = [];
  const root = record(signedInput);
  if (!root) {
    return {
      ok: false,
      errors: [{ code: 'INVALID_MANIFEST', message: 'signed release manifest must be an object' }],
    };
  }
  let manifest: ReleaseManifest;
  try {
    manifest = parseReleaseManifest(root.manifest);
  } catch (error) {
    return { ok: false, errors: [issue(error)] };
  }

  const digestResult = verifyReleaseDigest(manifest, root.digest as string);
  errors.push(...digestResult.errors);
  const signatureResult = verifyReleaseManifestSignature(
    manifest,
    root.signature,
    options.trustedKeys,
  );
  errors.push(...signatureResult.errors);

  if (options.environment) {
    errors.push(...verifyEnvironmentCompatibility(manifest, options.environment).errors);
  }

  return { ok: errors.length === 0, errors };
}

export function assertVerifiedReleaseManifest(result: VerificationResult): void {
  if (result.ok) return;
  const first = result.errors[0];
  if (!first) return;
  throw new ReleaseManifestError(
    first.code as ReleaseManifestError['code'],
    first.path ?? '$',
    first.message,
  );
}

export function verifySignedManifestWithCanonicalJson(
  manifestInput: ReleaseManifest,
  signature: ReleaseSignature,
  digest: string,
  trustedKeys: TrustedKeys,
): VerificationResult {
  const manifest = parseReleaseManifest(manifestInput);
  const errors: VerificationIssue[] = [];
  if (canonicalJson(manifest) !== canonicalJson(manifestInput)) {
    errors.push({ code: 'INVALID_MANIFEST', message: 'manifest changed while verifying' });
  }
  errors.push(...verifyReleaseDigest(manifest, digest).errors);
  errors.push(...verifyReleaseManifestSignature(manifest, signature, trustedKeys).errors);
  return { ok: errors.length === 0, errors };
}
