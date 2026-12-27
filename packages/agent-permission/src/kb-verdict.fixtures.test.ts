/**
 * T007 — Golden-fixture verdict matrix for the KB write gate.
 *
 * The verdict is a pure function of the caller's *effective* SpiceDB
 * capabilities on the page (edit / comment / view) plus two flags:
 *   - `requestReview`  — owner/editor opt-in self-review (FR-007)
 *   - `executionMode`  — workstream/routine mode; `ask_per_change` routes even
 *                        an editor/owner's agent edit to review (FR-011)
 *
 * Effective role is resolved by SpiceDB against the page (KB/folder/page
 * cascade) — tested as booleans here; the cascade itself is exercised by the
 * zed round-trip test (T006). This file pins the decision rule.
 *
 * Matrix (contracts/knowledge-base-api.md §PUT, workstream-kb-attachment.md):
 *   owner/editor (edit)    · normal            → allow_direct
 *   owner/editor (edit)    · requestReview      → redirect_to_draft (review)
 *   owner/editor (edit)    · ask_per_change      → redirect_to_draft (review)
 *   commentor (comment)    · any                → redirect_to_draft (propose)
 *   viewer (view)          · any                → deny (read-only, FR-006)
 *   none                    · any                → deny
 *   agent-for-editor auto  → allow_direct
 *   agent-for-editor ask  → redirect_to_draft
 *   agent-for-commentor   → redirect_to_draft (propose)
 *
 * Every `redirect_to_draft` verdict means the page head MUST stay unchanged —
 * the caller creates a draft File + ProposedFileChange, never touching head
 * (SC-007). That invariant is asserted by the integration tests (T023/T033);
 * here it is encoded by the verdict kind itself.
 */
import { describe, expect, it } from 'vitest';
import { decideKbVerdict, type KbVerdictInput } from './kb-verdict.js';

type Row = {
  name: string;
  input: KbVerdictInput;
  expectKind: 'allow_direct' | 'redirect_to_draft' | 'deny';
};

const MATRIX: Row[] = [
  // ── Human role verdicts (effective capability resolved by SpiceDB) ──
  {
    name: 'owner (edit) normal ⇒ direct',
    input: { edit: true, comment: true, view: true },
    expectKind: 'allow_direct',
  },
  {
    name: 'editor (edit) normal ⇒ direct',
    input: { edit: true, comment: true, view: true },
    expectKind: 'allow_direct',
  },
  {
    name: 'owner opt-in requestReview ⇒ review',
    input: { edit: true, comment: true, view: true, requestReview: true },
    expectKind: 'redirect_to_draft',
  },
  {
    name: 'editor opt-in requestReview ⇒ review',
    input: { edit: true, comment: true, view: true, requestReview: true },
    expectKind: 'redirect_to_draft',
  },
  {
    name: 'commentor (comment, not edit) ⇒ propose',
    input: { edit: false, comment: true, view: true },
    expectKind: 'redirect_to_draft',
  },
  {
    name: 'commentor with requestReview stays propose (already review)',
    input: { edit: false, comment: true, view: true, requestReview: true },
    expectKind: 'redirect_to_draft',
  },
  {
    name: 'viewer (view only) ⇒ deny',
    input: { edit: false, comment: false, view: true },
    expectKind: 'deny',
  },
  {
    name: 'none (no capability) ⇒ deny',
    input: { edit: false, comment: false, view: false },
    expectKind: 'deny',
  },

  // ── Agent / workstream execution modes (FR-011, FR-012) ──
  {
    name: 'agent-for-editor auto ⇒ direct',
    input: { edit: true, comment: true, view: true, executionMode: 'auto' },
    expectKind: 'allow_direct',
  },
  {
    name: 'agent-for-editor ask_per_change ⇒ review',
    input: { edit: true, comment: true, view: true, executionMode: 'ask_per_change' },
    expectKind: 'redirect_to_draft',
  },
  {
    name: 'agent-for-commentor (auto) ⇒ propose',
    input: { edit: false, comment: true, view: true, executionMode: 'auto' },
    expectKind: 'redirect_to_draft',
  },
  {
    name: 'agent-for-commentor (ask_per_change) ⇒ propose',
    input: { edit: false, comment: true, view: true, executionMode: 'ask_per_change' },
    expectKind: 'redirect_to_draft',
  },
  {
    name: 'agent-for-viewer (ask_per_change) ⇒ deny',
    input: { edit: false, comment: false, view: true, executionMode: 'ask_per_change' },
    expectKind: 'deny',
  },

  // ── Org-default role {viewer, editor, none} flows through the same gate ──
  {
    name: 'org-default viewer (view) ⇒ deny write',
    input: { edit: false, comment: false, view: true },
    expectKind: 'deny',
  },
  {
    name: 'org-default editor (edit) ⇒ direct',
    input: { edit: true, comment: true, view: true },
    expectKind: 'allow_direct',
  },
  {
    name: 'org-default none ⇒ deny',
    input: { edit: false, comment: false, view: false },
    expectKind: 'deny',
  },

  // ── requestReview wins over executionMode (both set → still review) ──
  {
    name: 'editor requestReview + ask_per_change ⇒ review',
    input: {
      edit: true,
      comment: true,
      view: true,
      requestReview: true,
      executionMode: 'ask_per_change',
    },
    expectKind: 'redirect_to_draft',
  },
];

describe('decideKbVerdict — golden matrix', () => {
  for (const row of MATRIX) {
    it(row.name, () => {
      const verdict = decideKbVerdict(row.input);
      expect(verdict.kind).toBe(row.expectKind);
    });
  }
});

describe('decideKbVerdict — review paths keep head unchanged', () => {
  // Every redirect_to_draft verdict means the caller MUST NOT touch the page
  // head — they create a draft File + ProposedFileChange instead (SC-007).
  // The verdict kind itself encodes this: redirect_to_draft ≠ allow_direct.
  const reviewInputs: KbVerdictInput[] = [
    { edit: true, comment: true, view: true, requestReview: true },
    { edit: true, comment: true, view: true, executionMode: 'ask_per_change' },
    { edit: false, comment: true, view: true },
    { edit: false, comment: true, view: true, executionMode: 'ask_per_change' },
  ];

  for (const input of reviewInputs) {
    it(`returns redirect_to_draft (not allow_direct) for ${JSON.stringify(input)}`, () => {
      const verdict = decideKbVerdict(input);
      expect(verdict.kind).toBe('redirect_to_draft');
      // allow_direct would mean head was written — the one thing review must not do.
      expect(verdict.kind).not.toBe('allow_direct');
    });
  }
});

describe('decideKbVerdict — deny reasons are populated', () => {
  it('viewer deny carries a reason', () => {
    const verdict = decideKbVerdict({ edit: false, comment: false, view: true });
    expect(verdict.kind).toBe('deny');
    if (verdict.kind === 'deny') expect(verdict.reason.length).toBeGreaterThan(0);
  });

  it('none deny carries a reason', () => {
    const verdict = decideKbVerdict({ edit: false, comment: false, view: false });
    expect(verdict.kind).toBe('deny');
    if (verdict.kind === 'deny') expect(verdict.reason.length).toBeGreaterThan(0);
  });
});