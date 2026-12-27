import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  InstallationManifestError,
  loadInstallationManifest,
  type InstallationManifest,
} from '../../packages/deployment-mode/src/manifest.js';

export type RedactedInstallationSummary = {
  name: string;
  mode: InstallationManifest['spec']['mode'];
  releaseVersion: string;
  releaseManifestDigest: string;
  organizationSlug: string | null;
  localAccounts: boolean;
  oidcConfigured: boolean;
  modelCredentialSecretRefs: number;
  connectorCredentialSecretRefs: number;
  observabilityConfigured: boolean;
  backupSchedule: string;
  controlPlaneConfigured: boolean;
};

export type InstallationValidationResult =
  | { ok: true; summary: RedactedInstallationSummary }
  | {
      ok: false;
      error: { code: string; path: string; message: string };
    };

export function summarizeInstallation(manifest: InstallationManifest): RedactedInstallationSummary {
  return {
    name: manifest.metadata.name,
    mode: manifest.spec.mode,
    releaseVersion: manifest.spec.release.version,
    releaseManifestDigest: manifest.spec.release.manifestDigest,
    organizationSlug: manifest.spec.organization?.slug ?? null,
    localAccounts: manifest.spec.identity.localAccounts,
    oidcConfigured: Boolean(manifest.spec.identity.oidc),
    modelCredentialSecretRefs: manifest.spec.providers.modelCredentialSecretRefs.length,
    connectorCredentialSecretRefs: manifest.spec.providers.connectorCredentialSecretRefs.length,
    observabilityConfigured: Boolean(manifest.spec.observability.otlpEndpoint),
    backupSchedule: manifest.spec.backup.schedule,
    controlPlaneConfigured: manifest.spec.controlPlane !== null,
  };
}

export function validateInstallationText(text: string): InstallationValidationResult {
  try {
    return {
      ok: true,
      summary: summarizeInstallation(loadInstallationManifest(text)),
    };
  } catch (error) {
    if (error instanceof InstallationManifestError) {
      return {
        ok: false,
        error: { code: error.code, path: error.path, message: error.message },
      };
    }
    return {
      ok: false,
      error: {
        code: 'INVALID_YAML',
        path: '$',
        message: 'installation manifest could not be read',
      },
    };
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const path = process.argv[2] ?? 'deploy/examples/gcp/installation.example.yaml';
  const result = validateInstallationText(readFileSync(path, 'utf8'));
  console.log(JSON.stringify(result, null, 2));
  if (!result.ok) process.exitCode = 1;
}
