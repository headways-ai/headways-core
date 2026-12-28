/**
 * Version-backed routine setup for human-initiated messaging turns.
 *
 * A messaging root must start from an immutable published RoutineVersion, not
 * from mutable routine fields and not from an adoption/personal home. This
 * module turns that version snapshot into the concrete pins a run needs:
 * startup skill versions resolved to exact published releases, the version's
 * system instruction, and its connector/KB restrictions.
 *
 * Two things are deliberately absent: the routine's static "First message" /
 * wait-for-user intro (a human already supplied the prompt) and any canned
 * simulated user seed. `staticIntro` is always null so callers cannot use it.
 */

import type { MessagingProvider } from './contracts.js';

export type RoutineSnapshotSkill = {
  skillId: string;
  isPrimary?: boolean;
  versionPin: string | null;
};
export type RoutineSnapshotConnector = { connectorKey: string; permission: string };
export type RoutineSnapshotKnowledgeBase = {
  knowledgeBaseId: string;
  scopeFolderId: string | null;
};

export type RoutineSnapshot = {
  name: string;
  description: string;
  instruction: string;
  systemInstruction: string;
  waitForUserIntro: string;
  fireMode: string;
  executionMode: string;
  approvalChannel: string;
  cron: string;
  timezone: string;
  skills: RoutineSnapshotSkill[];
  connectors: RoutineSnapshotConnector[];
  knowledgeBases: RoutineSnapshotKnowledgeBase[];
};

export type ResolvedSkillPin = { skillId: string; slug: string; version: string };

export class InvalidRoutineSnapshotError extends Error {
  constructor(readonly reason: string) {
    super(`invalid routine snapshot: ${reason}`);
    this.name = 'InvalidRoutineSnapshotError';
  }
}

export class UnresolvedSkillVersionError extends Error {
  constructor(readonly skillId: string) {
    super(`no published version for skill ${skillId}`);
    this.name = 'UnresolvedSkillVersionError';
  }
}

export type StartupSetup = {
  originatingRoutineVersionId: string;
  provider: MessagingProvider;
  /** The version's own instruction; the human's message is still the prompt. */
  systemInstruction: string;
  executionMode: string;
  approvalChannel: string;
  skills: ResolvedSkillPin[];
  connectors: Array<{ connectorKey: string; permission: string }>;
  knowledgeBases: Array<{ knowledgeBaseId: string; scopeFolderId: string | null }>;
  /** Always null: human-initiated prompts never use the static intro. */
  staticIntro: null;
};

/** Concrete release pins only: `1.2.3`, or an unpinned reference needing resolution. */
export function isConcreteVersion(version: string | null | undefined): boolean {
  return (
    typeof version === 'string' && /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(version.trim())
  );
}

function requireString(snapshot: Record<string, unknown>, key: string): string {
  const value = snapshot[key];
  return typeof value === 'string' ? value : '';
}

function requireArray<T>(snapshot: Record<string, unknown>, key: string): T[] {
  const value = snapshot[key];
  return Array.isArray(value) ? (value as T[]) : [];
}

/** Parse and validate a stored RoutineVersion.snapshot. */
export function parseRoutineSnapshot(raw: unknown): RoutineSnapshot {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new InvalidRoutineSnapshotError('not_an_object');
  }
  const snapshot = raw as Record<string, unknown>;
  if (typeof snapshot.name !== 'string' || snapshot.name.length === 0) {
    throw new InvalidRoutineSnapshotError('missing_name');
  }
  return {
    name: snapshot.name,
    description: requireString(snapshot, 'description'),
    instruction: requireString(snapshot, 'instruction'),
    systemInstruction: requireString(snapshot, 'systemInstruction'),
    waitForUserIntro: requireString(snapshot, 'waitForUserIntro'),
    fireMode: requireString(snapshot, 'fireMode'),
    executionMode: requireString(snapshot, 'executionMode'),
    approvalChannel: requireString(snapshot, 'approvalChannel'),
    cron: requireString(snapshot, 'cron'),
    timezone: requireString(snapshot, 'timezone'),
    skills: requireArray<RoutineSnapshotSkill>(snapshot, 'skills'),
    connectors: requireArray<RoutineSnapshotConnector>(snapshot, 'connectors'),
    knowledgeBases: requireArray<RoutineSnapshotKnowledgeBase>(snapshot, 'knowledgeBases'),
  };
}

/**
 * Resolve the startup pins for one messaging root.
 *
 * `resolvePublishedVersion` is only consulted for skills the snapshot left
 * unpinned (or pinned to a non-concrete reference). A missing published release
 * fails closed instead of guessing.
 */
export function resolveStartupSetup(input: {
  versionId: string;
  provider: MessagingProvider;
  snapshot: unknown;
  /** Current skill identity, keyed by the snapshot's skillId. */
  skills: Array<{ skillId: string; slug: string; versionPin: string | null }>;
  resolvePublishedVersion: (skillId: string) => string | null | undefined;
}): StartupSetup {
  const snapshot = parseRoutineSnapshot(input.snapshot);
  const skillsById = new Map(input.skills.map((skill) => [skill.skillId, skill]));
  const seen = new Set<string>();
  const pins: ResolvedSkillPin[] = [];

  for (const snap of snapshot.skills) {
    if (!snap || typeof snap.skillId !== 'string' || seen.has(snap.skillId)) continue;
    seen.add(snap.skillId);
    const skill = skillsById.get(snap.skillId);
    if (!skill) throw new UnresolvedSkillVersionError(snap.skillId);

    const pinned = isConcreteVersion(snap.versionPin)
      ? snap.versionPin!.trim()
      : isConcreteVersion(skill.versionPin)
        ? skill.versionPin!.trim()
        : null;
    const resolved = pinned ?? input.resolvePublishedVersion(snap.skillId);
    if (!isConcreteVersion(resolved)) throw new UnresolvedSkillVersionError(snap.skillId);
    pins.push({ skillId: snap.skillId, slug: skill.slug, version: resolved!.trim() });
  }

  return {
    originatingRoutineVersionId: input.versionId,
    provider: input.provider,
    systemInstruction: snapshot.systemInstruction,
    executionMode: snapshot.executionMode,
    approvalChannel: snapshot.approvalChannel,
    skills: pins,
    connectors: snapshot.connectors.map((connector) => ({
      connectorKey: connector.connectorKey,
      permission: connector.permission,
    })),
    knowledgeBases: snapshot.knowledgeBases.map((kb) => ({
      knowledgeBaseId: kb.knowledgeBaseId,
      scopeFolderId: kb.scopeFolderId,
    })),
    staticIntro: null,
  };
}
