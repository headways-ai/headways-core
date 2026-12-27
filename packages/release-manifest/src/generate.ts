import {
  RELEASE_MANIFEST_API_VERSION,
  ROLLOUT_STAGES,
  ReleaseManifestError,
  digestManifest,
  parseReleaseManifest,
  type ComponentReuse,
  type ReleaseComponent,
  type ReleaseContracts,
  type ReleaseInfrastructure,
  type ReleaseManifest,
  type ReleaseMigration,
  type ReleaseRecovery,
  type ReleaseReference,
  type RolloutStage,
} from './schema';

export type ReleaseComponentInput = Omit<ReleaseComponent, 'changed' | 'reusedFrom'> & {
  changed?: boolean;
  reusedFrom?: ComponentReuse;
};

export type GenerateReleaseManifestInput = {
  release: ReleaseReference;
  contracts: ReleaseContracts;
  components: readonly ReleaseComponentInput[];
  migrations?: readonly ReleaseMigration[];
  infrastructure?: readonly ReleaseInfrastructure[];
  rollout?: readonly RolloutStage[];
  recovery: ReleaseRecovery;
  previous?: ReleaseManifest;
};

function compare(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function descriptor(component: ReleaseComponent | ReleaseComponentInput) {
  return {
    name: component.name,
    image: component.image,
    sourcePath: component.sourcePath,
    sbom: component.sbom,
    provenance: component.provenance,
  };
}

function sameArtifact(left: ReleaseComponent | ReleaseComponentInput, right: ReleaseComponent) {
  return JSON.stringify(descriptor(left)) === JSON.stringify(descriptor(right));
}

function reuseFromPrevious(previous: ReleaseManifest): ComponentReuse {
  return {
    releaseTag: previous.release.tag,
    sourceCommit: previous.release.sourceCommit,
    manifestDigest: digestManifest(previous),
  };
}

function resolveComponent(
  input: ReleaseComponentInput,
  previous: ReleaseManifest | undefined,
  previousComponent: ReleaseComponent | undefined,
): ReleaseComponent {
  const path = `components.${input.name}`;
  const unchanged = input.changed === false || input.reusedFrom !== undefined;
  const matchesPrevious = previousComponent ? sameArtifact(input, previousComponent) : false;

  if (unchanged) {
    if (previousComponent && !matchesPrevious) {
      throw new ReleaseManifestError(
        'UNCHANGED_COMPONENT_DIFFERS',
        path,
        'the artifact differs from the prior release while claiming it is unchanged',
      );
    }
    if (input.changed === true) {
      throw new ReleaseManifestError(
        'UNEXPECTED_COMPONENT_CHANGE',
        path,
        'a changed component cannot claim reuse of a prior artifact',
      );
    }
    const reusedFrom =
      input.reusedFrom ?? (previous && previousComponent ? reuseFromPrevious(previous) : undefined);
    if (!reusedFrom) {
      throw new ReleaseManifestError(
        'UNCHANGED_COMPONENT_PROVENANCE_REQUIRED',
        path,
        'an unchanged component must name its prior release provenance',
      );
    }
    return { ...descriptor(input), changed: false, reusedFrom };
  }

  if (input.changed === undefined && previous && matchesPrevious) {
    return { ...descriptor(input), changed: false, reusedFrom: reuseFromPrevious(previous) };
  }

  return { ...descriptor(input), changed: input.changed ?? true };
}

function sortedRollout(input: readonly RolloutStage[] | undefined): RolloutStage[] {
  if (!input) return [...ROLLOUT_STAGES];
  const seen = new Set<string>();
  for (const [index, stage] of input.entries()) {
    if (!ROLLOUT_STAGES.includes(stage) || seen.has(stage)) {
      throw new ReleaseManifestError(
        'ROLLOUT_ORDER_INVALID',
        `rollout[${index}]`,
        `invalid or repeated stage: ${stage}`,
      );
    }
    seen.add(stage);
  }
  return [...input].sort(
    (left, right) => ROLLOUT_STAGES.indexOf(left) - ROLLOUT_STAGES.indexOf(right),
  );
}

export function generateReleaseManifest(input: GenerateReleaseManifestInput): ReleaseManifest {
  const previous = input.previous ? parseReleaseManifest(input.previous) : undefined;
  const previousComponents = new Map(
    previous?.components.map((component) => [component.name, component]) ?? [],
  );
  const components = [...input.components]
    .sort((left, right) => compare(left.name, right.name))
    .map((component) =>
      resolveComponent(component, previous, previousComponents.get(component.name)),
    );
  const migrations = [...(input.migrations ?? [])].sort(
    (left, right) => compare(left.id, right.id) || compare(left.phase, right.phase),
  );
  const infrastructure = [...(input.infrastructure ?? [])].sort((left, right) =>
    compare(left.name, right.name),
  );

  return parseReleaseManifest({
    apiVersion: RELEASE_MANIFEST_API_VERSION,
    release: input.release,
    contracts: input.contracts,
    components,
    migrations,
    infrastructure,
    rollout: sortedRollout(input.rollout),
    recovery: input.recovery,
  });
}
