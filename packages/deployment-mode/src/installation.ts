import {
  parseInstallationManifest,
  type InstallationManifest,
  type InstallationMode,
} from './manifest';

export class InstallationModeError extends Error {
  readonly code: 'MODE_IMMUTABLE';
  readonly storedMode: InstallationMode;
  readonly requestedMode: InstallationMode;

  constructor(storedMode: InstallationMode, requestedMode: InstallationMode) {
    super(
      `installation mode is immutable: stored ${storedMode}, manifest requested ${requestedMode}`,
    );
    this.name = 'InstallationModeError';
    this.code = 'MODE_IMMUTABLE';
    this.storedMode = storedMode;
    this.requestedMode = requestedMode;
  }
}

export function assertInstallationModeImmutable(
  storedMode: InstallationMode | null | undefined,
  requestedMode: InstallationMode,
): InstallationMode {
  if (storedMode === null || storedMode === undefined) return requestedMode;
  if (storedMode !== requestedMode) throw new InstallationModeError(storedMode, requestedMode);
  return storedMode;
}

export function loadInstallationMode(input: {
  storedMode: InstallationMode | null | undefined;
  manifest: unknown;
}): { mode: InstallationMode; initialized: boolean; manifest: InstallationManifest } {
  const manifest = parseInstallationManifest(input.manifest);
  const initialized = input.storedMode === null || input.storedMode === undefined;
  const mode = assertInstallationModeImmutable(input.storedMode, manifest.spec.mode);
  return { mode, initialized, manifest };
}
