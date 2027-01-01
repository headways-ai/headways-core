// SPDX-License-Identifier: Apache-2.0
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const RELEASE_MANIFEST_API_VERSION = 'release.headways.dev/v1';
export const COMPOSITION_PROOF_API_VERSION = 'extensions.headways.dev/v1';
export const COMPOSITION_PROOF_KIND = 'CompositionProofV1';

export const ROLLOUT_STAGES = [
  'preflight',
  'backup',
  'infrastructure',
  'schema-expand',
  'control-plane',
  'data-plane',
  'schema-contract',
  'verify',
] as const;

const COMMIT_RE = /^[0-9a-f]{40}$/;
const DIGEST_RE = /^sha256:[0-9a-f]{64}$/;
const TAG_RE = /^v[0-9]+\.[0-9]+\.[0-9]+(?:-hotfix\.[0-9]+)?$/;
const VERSION_RE = /^[0-9]+\.[0-9]+\.[0-9]+(?:-hotfix\.[0-9]+)?$/;
const IMAGE_DIGEST_RE = /^[^\s@]+@sha256:[0-9a-f]{64}$/;
const PRIVATE_SCOPE_RE = /@headways-[a-z0-9-]+\//i;
const PRIVATE_HOST_RE = /\b(?:gcr\.io|ghcr\.io|docker\.io|pkg\.dev|amazonaws\.com|headways\.ai|run\.app)\b/i;
const EXTENSION_ROUTE_RE = /^\/settings\/extensions\/[a-z0-9][a-z0-9-]*$/;
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

export type CompositionError = {
  code: string;
  path: string;
  message: string;
};

export type VerifyCompositionInput = {
  manifest: unknown;
  composition?: unknown;
  coreWebBuildDigest?: string;
  strict?: boolean;
};

export type VerifyCompositionResult = {
  ok: boolean;
  errors: CompositionError[];
  transitionDebt: string[];
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function extractDigest(imageRef: string): string | null {
  const idx = imageRef.lastIndexOf('@');
  if (idx === -1) return null;
  const digest = imageRef.slice(idx + 1);
  return DIGEST_RE.test(digest) ? digest : null;
}

const ALLOWED_MANIFEST_KEYS = new Set([
  'apiVersion',
  'release',
  'contracts',
  'components',
  'migrations',
  'infrastructure',
  'rollout',
  'recovery',
]);
const ALLOWED_MIGRATION_KEYS = new Set(['id', 'phase']);
const ALLOWED_INFRA_KEYS = new Set(['name', 'moduleDigest']);

function rejectUnknownKeys(
  obj: Record<string, unknown>,
  allowed: Set<string>,
  path: string,
  errors: CompositionError[],
): void {
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) {
      errors.push({ code: 'UNKNOWN_FIELD', path: `${path}.${key}`, message: `unexpected property "${key}"` });
    }
  }
}

function validateManifest(
  raw: unknown,
  errors: CompositionError[],
  transitionDebt: string[],
): { releaseTag: string | null; sourceCommit: string | null; imageDigests: Map<string, string> } {
  const imageDigests = new Map<string, string>();
  if (!isRecord(raw)) {
    errors.push({ code: 'INVALID_MANIFEST', path: '$', message: 'manifest must be an object' });
    return { releaseTag: null, sourceCommit: null, imageDigests };
  }
  rejectUnknownKeys(raw, ALLOWED_MANIFEST_KEYS, '$', errors);

  if (raw.apiVersion !== RELEASE_MANIFEST_API_VERSION) {
    errors.push({
      code: 'INVALID_API_VERSION',
      path: '$.apiVersion',
      message: `expected ${RELEASE_MANIFEST_API_VERSION}`,
    });
  }

  let releaseTag: string | null = null;
  let sourceCommit: string | null = null;
  if (!isRecord(raw.release)) {
    errors.push({ code: 'INVALID_RELEASE', path: '$.release', message: 'release must be an object' });
  } else {
    const version = typeof raw.release.version === 'string' ? raw.release.version : '';
    const tag = typeof raw.release.tag === 'string' ? raw.release.tag : '';
    if (!VERSION_RE.test(version)) {
      errors.push({ code: 'INVALID_VERSION', path: '$.release.version', message: 'invalid semver version' });
    }
    if (!TAG_RE.test(tag)) {
      errors.push({ code: 'INVALID_TAG', path: '$.release.tag', message: 'invalid semver tag' });
    } else if (VERSION_RE.test(version) && tag !== `v${version}`) {
      errors.push({ code: 'TAG_VERSION_MISMATCH', path: '$.release.tag', message: `tag must equal v${version}` });
    } else {
      releaseTag = tag;
    }
    if (typeof raw.release.sourceCommit !== 'string' || !COMMIT_RE.test(raw.release.sourceCommit)) {
      errors.push({ code: 'INVALID_COMMIT', path: '$.release.sourceCommit', message: 'expected 40-hex commit SHA' });
    } else {
      sourceCommit = raw.release.sourceCommit;
    }
    if (typeof raw.release.strategyCommit !== 'string' || !COMMIT_RE.test(raw.release.strategyCommit)) {
      errors.push({ code: 'INVALID_COMMIT', path: '$.release.strategyCommit', message: 'expected 40-hex commit SHA' });
    }
    if (typeof raw.release.strategyDigest !== 'string' || !DIGEST_RE.test(raw.release.strategyDigest)) {
      errors.push({ code: 'INVALID_DIGEST', path: '$.release.strategyDigest', message: 'expected sha256 digest' });
    }
    if (typeof raw.release.authorizedAt !== 'string' || Number.isNaN(Date.parse(raw.release.authorizedAt))) {
      errors.push({ code: 'INVALID_TIMESTAMP', path: '$.release.authorizedAt', message: 'expected ISO date-time' });
    }
  }

  if (!isRecord(raw.contracts)) {
    errors.push({ code: 'INVALID_CONTRACTS', path: '$.contracts', message: 'contracts must be an object' });
  } else {
    for (const key of ['schema', 'deployment', 'controlPlane', 'extensionApi', 'archive']) {
      if (typeof raw.contracts[key] !== 'string' || raw.contracts[key].length === 0) {
        errors.push({ code: 'MISSING_CONTRACT', path: `$.contracts.${key}`, message: 'contract version required' });
      }
    }
  }

  if (!Array.isArray(raw.components) || raw.components.length === 0) {
    errors.push({ code: 'INVALID_COMPONENTS', path: '$.components', message: 'at least one component required' });
  } else {
    const seen = new Set<string>();
    for (const [idx, comp] of raw.components.entries()) {
      const path = `$.components[${idx}]`;
      if (!isRecord(comp)) {
        errors.push({ code: 'INVALID_COMPONENT', path, message: 'component must be an object' });
        continue;
      }
      const name = typeof comp.name === 'string' ? comp.name : '';
      if (!name) {
        errors.push({ code: 'MISSING_COMPONENT_NAME', path: `${path}.name`, message: 'component name required' });
      } else if (seen.has(name)) {
        errors.push({ code: 'DUPLICATE_COMPONENT', path: `${path}.name`, message: `duplicate component ${name}` });
      } else {
        seen.add(name);
      }

      const image = typeof comp.image === 'string' ? comp.image : '';
      if (!IMAGE_DIGEST_RE.test(image)) {
        errors.push({ code: 'IMAGE_NOT_DIGEST_PINNED', path: `${path}.image`, message: 'image must be pinned by @sha256:<64-hex>' });
      } else {
        const digest = extractDigest(image);
        if (digest && name) imageDigests.set(name, digest);
        if (PRIVATE_HOST_RE.test(image)) {
          transitionDebt.push(`Private/cloud registry reference in ${path}.image: ${image}`);
        }
      }

      if (typeof comp.sourcePath !== 'string' || !comp.sourcePath || comp.sourcePath.startsWith('/') || comp.sourcePath.includes('..')) {
        errors.push({ code: 'INVALID_SOURCE_PATH', path: `${path}.sourcePath`, message: 'relative sourcePath required' });
      }
      if (typeof comp.sbom !== 'string' || !comp.sbom) {
        errors.push({ code: 'MISSING_SBOM', path: `${path}.sbom`, message: 'SBOM reference required' });
      }
      if (typeof comp.provenance !== 'string' || !comp.provenance) {
        errors.push({ code: 'MISSING_PROVENANCE', path: `${path}.provenance`, message: 'provenance reference required' });
      }

      const serialized = JSON.stringify(comp);
      if (PRIVATE_SCOPE_RE.test(serialized)) {
        errors.push({ code: 'PRIVATE_DEPENDENCY_LEAK', path, message: 'private @headways-* scope detected in component metadata' });
      }

      if (comp.changed === false) {
        if (!isRecord(comp.reusedFrom)) {
          errors.push({ code: 'MISSING_REUSED_FROM', path: `${path}.reusedFrom`, message: 'unchanged component requires reusedFrom' });
        } else {
          if (typeof comp.reusedFrom.releaseTag !== 'string' || !TAG_RE.test(comp.reusedFrom.releaseTag)) {
            errors.push({ code: 'INVALID_REUSED_FROM', path: `${path}.reusedFrom.releaseTag`, message: 'invalid releaseTag' });
          }
          if (typeof comp.reusedFrom.sourceCommit !== 'string' || !COMMIT_RE.test(comp.reusedFrom.sourceCommit)) {
            errors.push({ code: 'INVALID_REUSED_FROM', path: `${path}.reusedFrom.sourceCommit`, message: 'invalid sourceCommit' });
          }
          if (typeof comp.reusedFrom.manifestDigest !== 'string' || !DIGEST_RE.test(comp.reusedFrom.manifestDigest)) {
            errors.push({ code: 'INVALID_REUSED_FROM', path: `${path}.reusedFrom.manifestDigest`, message: 'invalid manifestDigest' });
          }
        }
      } else if (comp.changed === true) {
        if (comp.reusedFrom !== undefined) {
          errors.push({ code: 'UNEXPECTED_REUSED_FROM', path: `${path}.reusedFrom`, message: 'changed component must not set reusedFrom' });
        }
      } else {
        errors.push({ code: 'INVALID_CHANGED_FLAG', path: `${path}.changed`, message: 'changed must be a boolean' });
      }
    }
  }

  if (!Array.isArray(raw.migrations)) {
    errors.push({ code: 'INVALID_MIGRATIONS', path: '$.migrations', message: 'migrations must be an array' });
  } else {
    const migrationIds = new Set<string>();
    for (const [idx, entry] of raw.migrations.entries()) {
      const path = `$.migrations[${idx}]`;
      if (!isRecord(entry)) {
        errors.push({ code: 'INVALID_MIGRATION', path, message: 'migration must be an object' });
        continue;
      }
      rejectUnknownKeys(entry, ALLOWED_MIGRATION_KEYS, path, errors);
      const id = typeof entry.id === 'string' ? entry.id.trim() : '';
      if (!id) {
        errors.push({ code: 'MISSING_MIGRATION_ID', path: `${path}.id`, message: 'non-empty migration id required' });
      } else if (migrationIds.has(id)) {
        errors.push({ code: 'DUPLICATE_MIGRATION', path: `${path}.id`, message: `duplicate migration ${id}` });
      } else {
        migrationIds.add(id);
      }
      if (entry.phase !== 'expand' && entry.phase !== 'contract') {
        errors.push({ code: 'INVALID_MIGRATION_PHASE', path: `${path}.phase`, message: 'phase must be expand or contract' });
      }
    }
  }

  if (!Array.isArray(raw.infrastructure)) {
    errors.push({ code: 'INVALID_INFRASTRUCTURE', path: '$.infrastructure', message: 'infrastructure must be an array' });
  } else {
    const infraNames = new Set<string>();
    for (const [idx, entry] of raw.infrastructure.entries()) {
      const path = `$.infrastructure[${idx}]`;
      if (!isRecord(entry)) {
        errors.push({ code: 'INVALID_INFRASTRUCTURE_ENTRY', path, message: 'infrastructure entry must be an object' });
        continue;
      }
      rejectUnknownKeys(entry, ALLOWED_INFRA_KEYS, path, errors);
      const name = typeof entry.name === 'string' ? entry.name.trim() : '';
      if (!name) {
        errors.push({ code: 'MISSING_INFRASTRUCTURE_NAME', path: `${path}.name`, message: 'non-empty infrastructure name required' });
      } else if (infraNames.has(name)) {
        errors.push({ code: 'DUPLICATE_INFRASTRUCTURE', path: `${path}.name`, message: `duplicate infrastructure ${name}` });
      } else {
        infraNames.add(name);
      }
      if (typeof entry.moduleDigest !== 'string' || !DIGEST_RE.test(entry.moduleDigest)) {
        errors.push({ code: 'INVALID_MODULE_DIGEST', path: `${path}.moduleDigest`, message: 'expected sha256 digest' });
      }
    }
  }

  if (!Array.isArray(raw.rollout) || raw.rollout.length === 0) {
    errors.push({ code: 'INVALID_ROLLOUT', path: '$.rollout', message: 'at least one rollout stage required' });
  } else {
    let lastIdx = -1;
    for (const [idx, stage] of raw.rollout.entries()) {
      const stageIdx = ROLLOUT_STAGES.indexOf(stage as (typeof ROLLOUT_STAGES)[number]);
      if (stageIdx === -1) {
        errors.push({ code: 'INVALID_ROLLOUT_STAGE', path: `$.rollout[${idx}]`, message: `unknown rollout stage: ${String(stage)}` });
      } else if (stageIdx <= lastIdx) {
        errors.push({ code: 'ROLLOUT_ORDER_INVALID', path: `$.rollout[${idx}]`, message: `stage ${String(stage)} is out of canonical order or duplicated` });
      } else {
        lastIdx = stageIdx;
      }
    }
  }

  if (!isRecord(raw.recovery) || typeof raw.recovery.guide !== 'string' || !raw.recovery.guide || !Array.isArray(raw.recovery.rollbackCompatible)) {
    errors.push({ code: 'INVALID_RECOVERY', path: '$.recovery', message: 'recovery guide and rollbackCompatible array required' });
  }

  return { releaseTag, sourceCommit, imageDigests };
}

function validateComposition(
  raw: unknown,
  releaseInfo: { releaseTag: string | null; sourceCommit: string | null; imageDigests: Map<string, string> },
  expectedBundleDigest: string | undefined,
  errors: CompositionError[],
  transitionDebt: string[],
): void {
  if (!isRecord(raw)) {
    errors.push({ code: 'INVALID_COMPOSITION', path: '$.composition', message: 'composition must be an object' });
    return;
  }

  if (raw.apiVersion !== COMPOSITION_PROOF_API_VERSION || raw.kind !== COMPOSITION_PROOF_KIND || raw.proofOnly !== true) {
    errors.push({
      code: 'INVALID_COMPOSITION_HEADER',
      path: '$.composition',
      message: `expected apiVersion=${COMPOSITION_PROOF_API_VERSION}, kind=${COMPOSITION_PROOF_KIND}, proofOnly=true`,
    });
  }

  if (!isRecord(raw.core)) {
    errors.push({ code: 'MISSING_COMPOSITION_CORE', path: '$.composition.core', message: 'core section required' });
    return;
  }

  const coreBundleDigest = typeof raw.core.coreWebBuildDigest === 'string' ? raw.core.coreWebBuildDigest : '';
  const stockWebDigest = typeof raw.core.stockWebImageDigest === 'string' ? raw.core.stockWebImageDigest : '';
  if (!DIGEST_RE.test(coreBundleDigest)) {
    errors.push({ code: 'INVALID_BUNDLE_DIGEST', path: '$.composition.core.coreWebBuildDigest', message: 'expected sha256 digest' });
  } else if (expectedBundleDigest && coreBundleDigest !== expectedBundleDigest) {
    errors.push({ code: 'BUNDLE_DIGEST_MISMATCH', path: '$.composition.core.coreWebBuildDigest', message: 'does not match packaged core-web-build digest' });
  }
  if (!DIGEST_RE.test(stockWebDigest)) {
    errors.push({ code: 'INVALID_STOCK_WEB_DIGEST', path: '$.composition.core.stockWebImageDigest', message: 'expected sha256 digest' });
  } else if (releaseInfo.imageDigests.has('web') && releaseInfo.imageDigests.get('web') !== stockWebDigest) {
    errors.push({ code: 'STOCK_WEB_DIGEST_MISMATCH', path: '$.composition.core.stockWebImageDigest', message: 'stock web digest must match release manifest web component' });
  }
  if (coreBundleDigest && stockWebDigest && coreBundleDigest === stockWebDigest) {
    errors.push({ code: 'BUNDLE_NOT_DISTINCT', path: '$.composition.core.coreWebBuildDigest', message: 'core-web-build bundle digest must be distinct from stock web image digest' });
  }

  if (releaseInfo.releaseTag && raw.core.releaseTag !== releaseInfo.releaseTag) {
    errors.push({ code: 'RELEASE_TAG_MISMATCH', path: '$.composition.core.releaseTag', message: `expected ${releaseInfo.releaseTag}` });
  }
  if (releaseInfo.sourceCommit && raw.core.sourceCommit !== releaseInfo.sourceCommit) {
    errors.push({ code: 'SOURCE_COMMIT_MISMATCH', path: '$.composition.core.sourceCommit', message: `expected ${releaseInfo.sourceCommit}` });
  }

  if (!Array.isArray(raw.reusedImages) || raw.reusedImages.length === 0) {
    errors.push({ code: 'MISSING_REUSED_IMAGES', path: '$.composition.reusedImages', message: 'reusedImages must be non-empty' });
  } else {
    for (const [idx, entry] of raw.reusedImages.entries()) {
      const path = `$.composition.reusedImages[${idx}]`;
      if (!isRecord(entry) || typeof entry.name !== 'string' || typeof entry.digest !== 'string') {
        errors.push({ code: 'INVALID_REUSED_IMAGE', path, message: 'name and digest required' });
        continue;
      }
      if (!DIGEST_RE.test(entry.digest)) {
        errors.push({ code: 'INVALID_DIGEST', path: `${path}.digest`, message: 'expected sha256 digest' });
        continue;
      }
      const expected = releaseInfo.imageDigests.get(entry.name);
      if (expected && entry.digest !== expected) {
        errors.push({
          code: 'IMAGE_DIGEST_NOT_REUSED',
          path: `${path}.digest`,
          message: `component ${entry.name} digest ${entry.digest} does not match core release digest ${expected}`,
        });
      }
    }
  }

  if (raw.externalAdapter !== undefined) {
    const path = '$.composition.externalAdapter';
    if (!isRecord(raw.externalAdapter)) {
      errors.push({ code: 'INVALID_ADAPTER', path, message: 'externalAdapter must be an object' });
    } else {
      if (raw.externalAdapter.auth !== 'bearer') {
        errors.push({ code: 'ADAPTER_AUTH_DENIED', path: `${path}.auth`, message: 'external adapter must require bearer auth' });
      }
      const endpoint = typeof raw.externalAdapter.endpoint === 'string' ? raw.externalAdapter.endpoint : '';
      let parsed: URL | null = null;
      try {
        parsed = new URL(endpoint);
      } catch {
        errors.push({ code: 'ADAPTER_ENDPOINT_INVALID', path: `${path}.endpoint`, message: 'invalid adapter endpoint URL' });
      }
      if (parsed) {
        if (parsed.protocol === 'http:' && !LOOPBACK_HOSTS.has(parsed.hostname)) {
          errors.push({ code: 'ADAPTER_INSECURE_HTTP_DENIED', path: `${path}.endpoint`, message: 'non-loopback HTTP adapter endpoints are denied' });
        }
        if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
          errors.push({ code: 'ADAPTER_PROTOCOL_DENIED', path: `${path}.endpoint`, message: `unsupported protocol ${parsed.protocol}` });
        }
        if (PRIVATE_HOST_RE.test(parsed.hostname)) {
          transitionDebt.push(`Private host in synthetic adapter endpoint: ${parsed.hostname}`);
        }
      }
      if (typeof raw.externalAdapter.sourceDigest !== 'string' || !DIGEST_RE.test(raw.externalAdapter.sourceDigest)) {
        errors.push({ code: 'INVALID_ADAPTER_DIGEST', path: `${path}.sourceDigest`, message: 'expected sha256 digest' });
      }
    }
  }

  if (raw.privateWeb !== undefined) {
    const path = '$.composition.privateWeb';
    if (!isRecord(raw.privateWeb)) {
      errors.push({ code: 'INVALID_PRIVATE_WEB', path, message: 'privateWeb must be an object' });
    } else {
      if (typeof raw.privateWeb.justification !== 'string' || raw.privateWeb.justification.trim().length === 0) {
        errors.push({ code: 'MISSING_PRIVATE_WEB_JUSTIFICATION', path: `${path}.justification`, message: 'justification required' });
      }
      if (!isRecord(raw.privateWeb.route) || typeof raw.privateWeb.route.path !== 'string' || !EXTENSION_ROUTE_RE.test(raw.privateWeb.route.path)) {
        errors.push({ code: 'INVALID_EXTENSION_ROUTE', path: `${path}.route.path`, message: 'must match /settings/extensions/<id>' });
      }
      if (!isRecord(raw.privateWeb.build)) {
        errors.push({ code: 'MISSING_PRIVATE_WEB_BUILD', path: `${path}.build`, message: 'build section required' });
      } else {
        if (raw.privateWeb.build.base !== 'core-web-build') {
          errors.push({ code: 'INVALID_WEB_BUILD_BASE', path: `${path}.build.base`, message: 'must equal core-web-build' });
        }
        if (raw.privateWeb.build.baseDigest !== coreBundleDigest) {
          errors.push({ code: 'WEB_BUILD_BASE_DIGEST_MISMATCH', path: `${path}.build.baseDigest`, message: 'must match core.coreWebBuildDigest unmodified' });
        }
        if (!Array.isArray(raw.privateWeb.build.dependencyOverrides) || raw.privateWeb.build.dependencyOverrides.length > 0) {
          errors.push({ code: 'DEPENDENCY_OVERRIDE_DENIED', path: `${path}.build.dependencyOverrides`, message: 'dependencyOverrides must be empty' });
        }
        if (!Array.isArray(raw.privateWeb.build.patchedCoreFiles) || raw.privateWeb.build.patchedCoreFiles.length > 0) {
          errors.push({ code: 'PATCHED_CORE_FILES_DENIED', path: `${path}.build.patchedCoreFiles`, message: 'patchedCoreFiles must be empty' });
        }
      }
    }
  }

  if (PRIVATE_SCOPE_RE.test(JSON.stringify(raw))) {
    errors.push({ code: 'PRIVATE_DEPENDENCY_LEAK', path: '$.composition', message: 'private @headways-* scope detected in composition' });
  }
}

export function verifyComposition(input: VerifyCompositionInput): VerifyCompositionResult {
  const errors: CompositionError[] = [];
  const transitionDebt: string[] = [];

  const releaseInfo = validateManifest(input.manifest, errors, transitionDebt);

  if (input.coreWebBuildDigest !== undefined && !DIGEST_RE.test(input.coreWebBuildDigest)) {
    errors.push({ code: 'INVALID_BUNDLE_DIGEST', path: '$.coreWebBuildDigest', message: 'expected sha256 digest' });
  } else if (
    input.coreWebBuildDigest &&
    releaseInfo.imageDigests.has('web') &&
    releaseInfo.imageDigests.get('web') === input.coreWebBuildDigest
  ) {
    errors.push({
      code: 'BUNDLE_NOT_DISTINCT',
      path: '$.coreWebBuildDigest',
      message: 'core-web-build bundle digest must be distinct from stock web image digest',
    });
  }

  if (input.composition !== undefined) {
    validateComposition(input.composition, releaseInfo, input.coreWebBuildDigest, errors, transitionDebt);
  }

  if (input.strict) {
    for (const item of transitionDebt) {
      errors.push({ code: 'TRANSITION_DEBT_FORBIDDEN', path: '$', message: item });
    }
  }

  return { ok: errors.length === 0, errors, transitionDebt };
}

function parseArg(args: string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  if (idx === -1) return undefined;
  return args[idx + 1];
}

function main(argv: string[]): number {
  const manifestPath = parseArg(argv, '--manifest');
  if (!manifestPath) {
    console.error('Usage: node scripts/release/verify-composition.ts --manifest <path> [--composition <path>] [--bundle-digest <sha256:...>] [--strict] [--json]');
    return 2;
  }
  const compositionPath = parseArg(argv, '--composition');
  const coreWebBuildDigest = parseArg(argv, '--bundle-digest');
  const strict = argv.includes('--strict');
  const json = argv.includes('--json');

  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const composition = compositionPath ? JSON.parse(readFileSync(compositionPath, 'utf8')) : undefined;
  const result = verifyComposition({ manifest, composition, coreWebBuildDigest, strict });

  if (json) {
    console.log(JSON.stringify(result, null, 2));
  } else if (result.ok) {
    console.log(`verify-composition: PASS debt=${result.transitionDebt.length}`);
  } else {
    console.error(`verify-composition: FAIL errors=${result.errors.length} debt=${result.transitionDebt.length}`);
    for (const err of result.errors) {
      console.error(`  FAIL ${err.code} ${err.path}: ${err.message}`);
    }
  }
  return result.ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2));
}
