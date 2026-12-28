import { describe, expect, it } from 'vitest';
import {
  InvalidRoutineSnapshotError,
  UnresolvedSkillVersionError,
  isConcreteVersion,
  parseRoutineSnapshot,
  resolveStartupSetup,
} from '../src/setup.js';

const baseSnapshot = {
  name: 'Incident digest',
  description: 'summarize incidents',
  instruction: 'look at the queue',
  systemInstruction: 'Be terse.',
  waitForUserIntro: 'STATIC-FIRST-MESSAGE',
  fireMode: 'waitForUser',
  executionMode: 'ask_per_change',
  approvalChannel: 'slack_dm',
  cron: '',
  timezone: 'UTC',
  skills: [{ skillId: 'skill-1', isPrimary: true, versionPin: null }],
  connectors: [{ connectorKey: 'slack', permission: 'requires_approval' }],
  knowledgeBases: [{ knowledgeBaseId: 'kb-1', scopeFolderId: null }],
};

const skill = { skillId: 'skill-1', slug: 'incident-triage', versionPin: null };

describe('snapshot parsing', () => {
  it('accepts a published routine snapshot', () => {
    const parsed = parseRoutineSnapshot(baseSnapshot);
    expect(parsed.name).toBe('Incident digest');
    expect(parsed.skills).toEqual([{ skillId: 'skill-1', isPrimary: true, versionPin: null }]);
  });

  it('rejects a missing or malformed snapshot instead of inventing setup', () => {
    expect(() => parseRoutineSnapshot(null)).toThrow(InvalidRoutineSnapshotError);
    expect(() => parseRoutineSnapshot([])).toThrow(InvalidRoutineSnapshotError);
    expect(() => parseRoutineSnapshot({ description: 'no name' })).toThrow(/missing_name/);
  });
});

describe('startup pins', () => {
  it('resolves an unpinned reference to the published release', () => {
    const setup = resolveStartupSetup({
      versionId: 'rv-1',
      provider: 'slack',
      snapshot: baseSnapshot,
      skills: [skill],
      resolvePublishedVersion: () => '2.4.1',
    });
    expect(setup.originatingRoutineVersionId).toBe('rv-1');
    expect(setup.skills).toEqual([
      { skillId: 'skill-1', slug: 'incident-triage', version: '2.4.1' },
    ]);
  });

  it('keeps a concrete pin from the version snapshot', () => {
    const setup = resolveStartupSetup({
      versionId: 'rv-1',
      provider: 'teams',
      snapshot: { ...baseSnapshot, skills: [{ skillId: 'skill-1', versionPin: '1.2.3' }] },
      skills: [{ ...skill, versionPin: '9.9.9' }],
      resolvePublishedVersion: () => {
        throw new Error('should not resolve a concrete pin');
      },
    });
    expect(setup.skills[0]).toMatchObject({ slug: 'incident-triage', version: '1.2.3' });
    expect(setup.provider).toBe('teams');
  });

  it('fails closed when an unpinned skill has no published release', () => {
    expect(() =>
      resolveStartupSetup({
        versionId: 'rv-1',
        provider: 'slack',
        snapshot: baseSnapshot,
        skills: [skill],
        resolvePublishedVersion: () => null,
      }),
    ).toThrow(UnresolvedSkillVersionError);
  });

  it('rejects a snapshot naming a skill the routine no longer has', () => {
    expect(() =>
      resolveStartupSetup({
        versionId: 'rv-1',
        provider: 'slack',
        snapshot: baseSnapshot,
        skills: [],
        resolvePublishedVersion: () => '1.0.0',
      }),
    ).toThrow(UnresolvedSkillVersionError);
  });

  it('deduplicates repeated skill entries and keeps deterministic order', () => {
    const setup = resolveStartupSetup({
      versionId: 'rv-1',
      provider: 'slack',
      snapshot: {
        ...baseSnapshot,
        skills: [
          { skillId: 'skill-1', versionPin: '1.0.0' },
          { skillId: 'skill-2', versionPin: '2.0.0' },
          { skillId: 'skill-1', versionPin: '1.0.0' },
        ],
      },
      skills: [skill, { skillId: 'skill-2', slug: 'second', versionPin: null }],
      resolvePublishedVersion: () => '3.0.0',
    });
    expect(setup.skills.map((pin) => pin.skillId)).toEqual(['skill-1', 'skill-2']);
  });
});

describe('human-initiated setup', () => {
  it('never exposes the static first message or a canned seed', () => {
    const setup = resolveStartupSetup({
      versionId: 'rv-1',
      provider: 'slack',
      snapshot: baseSnapshot,
      skills: [skill],
      resolvePublishedVersion: () => '1.0.0',
    });
    expect(setup.staticIntro).toBeNull();
    expect(JSON.stringify(setup)).not.toContain('STATIC-FIRST-MESSAGE');
  });

  it('carries the version restrictions without copying mutable routine state', () => {
    const setup = resolveStartupSetup({
      versionId: 'rv-1',
      provider: 'slack',
      snapshot: baseSnapshot,
      skills: [skill],
      resolvePublishedVersion: () => '1.0.0',
    });
    expect(setup.connectors).toEqual([{ connectorKey: 'slack', permission: 'requires_approval' }]);
    expect(setup.knowledgeBases).toEqual([{ knowledgeBaseId: 'kb-1', scopeFolderId: null }]);
    expect(setup.systemInstruction).toBe('Be terse.');
  });
});

describe('version pin format', () => {
  it('accepts semver releases and rejects floating references', () => {
    expect(isConcreteVersion('1.2.3')).toBe(true);
    expect(isConcreteVersion('1.2.3-beta.1')).toBe(true);
    expect(isConcreteVersion('latest')).toBe(false);
    expect(isConcreteVersion('1.2')).toBe(false);
    expect(isConcreteVersion(null)).toBe(false);
  });
});
