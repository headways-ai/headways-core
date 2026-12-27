/**
 * `evaluate(actor, action, target)` → SpiceDB check → PermissionVerdict.
 */
import type { PermissionVerdict } from './verdict.js';
import type { SpiceDbClient } from './spicedb.js';

export type Actor = { userId: string };
export type Action = 'read' | 'write' | 'delete' | 'share';
export type Target = { type: 'file' | 'folder' | 'task' | 'thread'; id: string };

export async function evaluate(
  _actor: Actor,
  _action: Action,
  _target: Target,
  _client: SpiceDbClient,
): Promise<PermissionVerdict> {
  return { kind: 'deny', reason: 'not implemented' };
}
