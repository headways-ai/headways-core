export const UI_EXTENSION_API_VERSION = 'extensions.headways.dev/v1' as const;

export type UiExtensionApiVersion = typeof UI_EXTENSION_API_VERSION;
export type UiExtensionCapabilityId = `COM-${string}`;

export type UiExtensionRouteV1 = {
  id: string;
  path: string;
  file: string;
  label: string;
};

export type UiExtensionNavigationV1 = {
  id: string;
  label: string;
  path: string;
  group?: string;
  icon?: string;
};

export type UiExtensionSettingsPanelV1 = {
  id: string;
  label: string;
  path: string;
  routeId?: string;
};

export type UiExtensionManifestV1 = {
  apiVersion: UiExtensionApiVersion;
  extensionId: string;
  capabilityIds: readonly UiExtensionCapabilityId[];
  compatibleCore: string;
  routes?: readonly UiExtensionRouteV1[];
  navigation?: readonly UiExtensionNavigationV1[];
  settingsPanels?: readonly UiExtensionSettingsPanelV1[];
};

export const PRIVATE_COMPOSITION_API_VERSION = 'composition.headways.dev/v1' as const;

export type PrivateCompositionApiVersion = typeof PRIVATE_COMPOSITION_API_VERSION;
export type ArtifactDigest = `sha256:${string}`;
export type ReusedCoreImageName = 'api' | 'worker' | 'agent-runner' | 'egress-gateway';

export type PrivateCompositionCoreV1 = {
  releaseTag: string;
  sourceCommit: string;
  releaseManifestDigest: ArtifactDigest;
  coreWebBuildDigest: ArtifactDigest;
  stockWebImageDigest: ArtifactDigest;
};

export type ReusedCoreImageV1 = {
  name: ReusedCoreImageName;
  digest: ArtifactDigest;
};

export type ExternalAdapterBindingV1 = {
  id: string;
  capabilityId: UiExtensionCapabilityId;
  apiVersion: string;
  endpoint: string;
  credentialRef: string;
  sourceDigest: ArtifactDigest;
};

export type PrivateWebBuildInputsV1 = {
  sourceRevision: string;
  manifestDigest: ArtifactDigest;
  extensionSourceDigest: ArtifactDigest;
  dependencyLockDigest: ArtifactDigest;
  nodeVersion: string;
  pnpmVersion: string;
};

export type PrivateWebBuildV1 = {
  justification: string;
  extensionId: string;
  baseCoreWebBuildDigest: ArtifactDigest;
  outputImageDigest: ArtifactDigest;
  buildInputs: PrivateWebBuildInputsV1;
  dependencyOverrides: readonly string[];
  patchedCoreFiles: readonly string[];
};

export type PrivateCompositionManifestV1 = {
  apiVersion: PrivateCompositionApiVersion;
  compositionId: string;
  publicCore: PrivateCompositionCoreV1;
  reusedImages: readonly ReusedCoreImageV1[];
  externalAdapters?: readonly ExternalAdapterBindingV1[];
  privateWeb?: PrivateWebBuildV1;
};
