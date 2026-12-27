/**
 * T004 — shared KB-editing wire contracts (workspace-types).
 *
 * Additive types/validators used by the API, agent-runner and web on top of the
 * existing save/reconcile/callback shapes. No new persistence entities.
 */
import { describe, it, expect } from 'vitest';
import {
  revisionRefSchema,
  textSnapshotSchema,
  mergeRegionSchema,
  resolutionSchema,
  RESOLUTIONS,
  editSuccessSchema,
  editConflictSchema,
  kbOutcomeSchema,
  kbSaveFailureFeedbackSchema,
  reconcileScopeSchema,
  revisionRefsAgree,
  normalizeReconcileScope,
  isContentOutcome,
  isStructuralOperation,
  KB_MERGE_MAX_COMBINED_BYTES,
  KB_MERGE_MAX_LINE_TOKENS,
  type RevisionRef,
} from './kb-edit.js';

const sha = (c: string) => c.repeat(64);
const ref = (over: Partial<RevisionRef> = {}): RevisionRef => ({
  revisionId: 'rev-3-1',
  version: 3,
  minorVersion: 1,
  blobSha256: sha('a'),
  ...over,
});

describe('RevisionRef', () => {
  it('accepts a complete, well-formed ref', () => {
    expect(revisionRefSchema.safeParse(ref()).success).toBe(true);
  });

  it('rejects a malformed blob hash (not 64 lowercase hex)', () => {
    expect(revisionRefSchema.safeParse(ref({ blobSha256: 'A'.repeat(64) })).success).toBe(false);
    expect(revisionRefSchema.safeParse(ref({ blobSha256: 'abc' })).success).toBe(false);
  });

  it('rejects a missing/empty revision id and non-integer or negative versions', () => {
    expect(revisionRefSchema.safeParse({ ...ref(), revisionId: '' }).success).toBe(false);
    expect(revisionRefSchema.safeParse(ref({ version: 1.5 })).success).toBe(false);
    expect(revisionRefSchema.safeParse(ref({ minorVersion: -1 })).success).toBe(false);
  });

  it('revisionRefsAgree requires id, pair and hash to all match', () => {
    expect(revisionRefsAgree(ref(), ref())).toBe(true);
    expect(revisionRefsAgree(ref(), ref({ revisionId: 'other' }))).toBe(false);
    expect(revisionRefsAgree(ref(), ref({ version: 4, minorVersion: 0 }))).toBe(false);
    expect(revisionRefsAgree(ref(), ref({ blobSha256: sha('b') }))).toBe(false);
  });

  it('textSnapshot pairs a ref with content', () => {
    expect(textSnapshotSchema.safeParse({ revision: ref(), content: '# page' }).success).toBe(true);
    expect(textSnapshotSchema.safeParse({ content: '# page' }).success).toBe(false);
  });
});

describe('Manual resolution modes', () => {
  it('exposes exactly the four documented modes', () => {
    expect([...RESOLUTIONS]).toEqual(['save', 'keep_mine', 'merge', 'resolved']);
  });

  it('rejects an unknown mode', () => {
    for (const mode of RESOLUTIONS) expect(resolutionSchema.safeParse(mode).success).toBe(true);
    expect(resolutionSchema.safeParse('force').success).toBe(false);
    expect(resolutionSchema.safeParse(undefined).success).toBe(false);
  });
});

describe('MergeRegion', () => {
  it('accepts a clean region and a conflict region', () => {
    expect(mergeRegionSchema.safeParse({ kind: 'clean', text: 'shared' }).success).toBe(true);
    expect(
      mergeRegionSchema.safeParse({
        kind: 'conflict',
        id: 'r0',
        baseText: 'base',
        mineText: 'mine',
        theirsText: 'theirs',
      }).success,
    ).toBe(true);
  });

  it('rejects a conflict region missing its id or texts', () => {
    expect(
      mergeRegionSchema.safeParse({ kind: 'conflict', baseText: 'b', mineText: 'm', theirsText: 't' })
        .success,
    ).toBe(false);
    expect(
      mergeRegionSchema.safeParse({ kind: 'conflict', id: 'r0', mineText: 'm', theirsText: 't' }).success,
    ).toBe(false);
  });

  it('rejects an unknown region kind', () => {
    expect(mergeRegionSchema.safeParse({ kind: 'nope', text: 'x' }).success).toBe(false);
  });
});

describe('EditSuccess / EditConflict', () => {
  it('accepts each success outcome; revision/content/proposal are optional', () => {
    for (const outcome of ['saved', 'merged', 'already_applied', 'awaiting_review']) {
      expect(editSuccessSchema.safeParse({ outcome }).success).toBe(true);
    }
    expect(editSuccessSchema.safeParse({ outcome: 'saved', revision: ref(), content: 'x' }).success).toBe(
      true,
    );
    expect(editSuccessSchema.safeParse({ outcome: 'awaiting_review', proposedChangeId: 'p1' }).success).toBe(
      true,
    );
  });

  it('conflict carries the authorized head, a reason and optional regions', () => {
    const conflict = {
      error: { code: 'CONFLICT', message: 'version conflict' },
      currentVersion: 4,
      currentMinorVersion: 0,
      base: ref(),
      head: { revision: ref({ version: 4, minorVersion: 0, revisionId: 'rev-4-0' }), content: 'theirs' },
      reason: 'overlap',
      regions: [{ kind: 'clean', text: 'a' }],
    };
    expect(editConflictSchema.safeParse(conflict).success).toBe(true);
    expect(editConflictSchema.safeParse({ ...conflict, base: null }).success).toBe(true);
    expect(editConflictSchema.safeParse({ ...conflict, regions: undefined }).success).toBe(true);
  });

  it('conflict rejects an unknown reason and a non-CONFLICT code', () => {
    const base = {
      error: { code: 'CONFLICT', message: 'x' },
      currentVersion: 4,
      currentMinorVersion: 0,
      base: null,
      head: { revision: ref(), content: 'c' },
    };
    expect(editConflictSchema.safeParse({ ...base, reason: 'merge_limit' }).success).toBe(true);
    expect(editConflictSchema.safeParse({ ...base, reason: 'bogus' }).success).toBe(false);
    expect(
      editConflictSchema.safeParse({ ...base, reason: 'overlap', error: { code: 'OTHER', message: 'x' } })
        .success,
    ).toBe(false);
  });
});

describe('KbOutcome', () => {
  it('content upsert names an authoritative revision', () => {
    const o = { operation: 'upsert', fileId: 'f1', path: 'knowledge/kb/p.md', outcome: 'merged', revision: ref() };
    expect(kbOutcomeSchema.safeParse(o).success).toBe(true);
    expect(isContentOutcome(kbOutcomeSchema.parse(o))).toBe(true);
  });

  it('delete and folder outcomes may carry only path identity', () => {
    expect(
      kbOutcomeSchema.safeParse({ operation: 'delete', fileId: 'f1', path: 'a.md', outcome: 'deleted' })
        .success,
    ).toBe(true);
    expect(
      kbOutcomeSchema.safeParse({ operation: 'folder', path: 'knowledge/kb/sub', outcome: 'folder_synced' })
        .success,
    ).toBe(true);
    expect(
      kbOutcomeSchema.safeParse({ operation: 'folder', path: 'knowledge/kb/sub', outcome: 'error', reason: 'denied' })
        .success,
    ).toBe(true);
  });

  it('rejects an unknown operation or outcome', () => {
    expect(kbOutcomeSchema.safeParse({ operation: 'rename', path: 'a', outcome: 'saved' }).success).toBe(false);
    expect(kbOutcomeSchema.safeParse({ operation: 'upsert', path: 'a', outcome: 'maybe' }).success).toBe(false);
  });

  it('isStructuralOperation flags delete and folder only', () => {
    expect(isStructuralOperation('upsert')).toBe(false);
    expect(isStructuralOperation('delete')).toBe(true);
    expect(isStructuralOperation('folder')).toBe(true);
  });
});

describe('KbSaveFailureFeedback', () => {
  const feedback = {
    code: 'KB_VERSION_CONFLICT',
    operation: 'upsert',
    path: 'knowledge/kb/p.md',
    base: ref(),
    detectedHead: ref({ revisionId: 'rev-4-0', version: 4, minorVersion: 0 }),
    reason: 'overlap',
    localFileRefreshed: true,
    refreshedRevision: ref({ revisionId: 'rev-4-0', version: 4, minorVersion: 0 }),
  };

  it('accepts a refreshed conflict and a failed-refresh variant', () => {
    expect(kbSaveFailureFeedbackSchema.safeParse(feedback).success).toBe(true);
    expect(
      kbSaveFailureFeedbackSchema.safeParse({
        ...feedback,
        localFileRefreshed: false,
        refreshedRevision: undefined,
        refreshError: 'download failed',
      }).success,
    ).toBe(true);
    expect(
      kbSaveFailureFeedbackSchema.safeParse({ ...feedback, base: null, detectedHead: null }).success,
    ).toBe(true);
  });

  it('rejects an unknown code', () => {
    expect(kbSaveFailureFeedbackSchema.safeParse({ ...feedback, code: 'NOPE' }).success).toBe(false);
  });
});

describe('reconcile scope', () => {
  it('omitted scope retains legacy behavior; kb is opt-in', () => {
    expect(normalizeReconcileScope(undefined)).toBe('all');
    expect(normalizeReconcileScope('kb')).toBe('kb');
    expect(reconcileScopeSchema.safeParse(undefined).success).toBe(true);
    expect(reconcileScopeSchema.safeParse('kb').success).toBe(true);
  });

  it('rejects an unknown scope', () => {
    expect(reconcileScopeSchema.safeParse('workstream').success).toBe(false);
    expect(() => normalizeReconcileScope('workstream')).toThrow();
  });
});

describe('merge bounds', () => {
  it('pins the provisional combined limits', () => {
    expect(KB_MERGE_MAX_COMBINED_BYTES).toBe(256 * 1024);
    expect(KB_MERGE_MAX_LINE_TOKENS).toBe(4000);
  });
});
