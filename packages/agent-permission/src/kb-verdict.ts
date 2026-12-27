/**
 * KB write verdict — pure decision rule (T010).
 *
 * The verdict is a pure function of the caller's *effective* SpiceDB
 * capabilities on the page (`edit` / `comment` / `view`) plus two flags:
 *   - `requestReview`  — owner/editor opt-in self-review (FR-007)
 *   - `executionMode`  — workstream/routine mode; `ask_per_change` routes
 *                        even an editor/owner's agent edit to review (FR-011)
 *
 * Effective role is resolved by SpiceDB against the page (KB/folder/page
 * cascade) by the caller and passed here as booleans; the cascade itself is
 * exercised by the zed round-trip test (T006). This module pins the rule and
 * is the single place the decision changes.
 *
 * Matrix (contracts/knowledge-base-api.md §PUT):
 *   edit (owner/editor) · normal            → allow_direct
 *   edit                · requestReview      → redirect_to_draft (review)
 *   edit                · ask_per_change      → redirect_to_draft (review)
 *   comment (not edit)  · any                → redirect_to_draft (propose)
 *   view                · any                → deny (read-only, FR-006)
 *   none                · any                → deny
 */
import type { PermissionVerdict } from './verdict.js';

export type KbVerdictInput = {
  /** Caller has effective `edit` on the page (owner/editor at any ancestor scope). */
  edit: boolean;
  /** Caller has effective `comment` on the page (commentor/editor/owner). */
  comment: boolean;
  /** Caller has effective `view` on the page (viewer+). */
  view: boolean;
  /** Owner/editor opt-in self-review (FR-007). */
  requestReview?: boolean;
  /** Workstream/routine execution mode; `ask_per_change` routes editor/owner agent edits to review. */
  executionMode?: 'auto' | 'ask_per_change';
};

export function decideKbVerdict(input: KbVerdictInput): PermissionVerdict {
  // No access at all — deny (not viewable ⇒ not editable, not proposable).
  if (!input.view && !input.edit && !input.comment) {
    return { kind: 'deny', reason: 'no access to this knowledge base page' };
  }

  // Viewer-only (view, no edit, no comment) — read-only; cannot edit or propose (FR-006).
  if (!input.edit && !input.comment) {
    return {
      kind: 'deny',
      reason: 'viewer role is read-only; cannot edit or propose changes',
    };
  }

  // Commentor (comment, not edit) — propose a change (becomes a pending review).
  if (!input.edit && input.comment) {
    return {
      kind: 'redirect_to_draft',
      reason: 'commenter role — change proposed as a pending review',
    };
  }

  // Editor/owner (edit). Opt-in self-review wins.
  if (input.requestReview) {
    return {
      kind: 'redirect_to_draft',
      reason: 'owner/editor requested review (FR-007)',
    };
  }

  // Agent/workstream execution mode: ask_per_change routes even editor/owner edits to review.
  if (input.executionMode === 'ask_per_change') {
    return {
      kind: 'redirect_to_draft',
      reason: 'workstream running in ask_per_change mode — edit routed to review',
    };
  }

  // Editor/owner, normal mode — direct write.
  return { kind: 'allow_direct' };
}