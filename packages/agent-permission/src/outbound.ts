/**
 * `evaluateOutbound(actor, connection, payload)` — verdict for outbound
 * actions over a Connection.
 */
import type { PermissionVerdict } from './verdict.js';

export type OutboundActor = { userId: string };
export type OutboundConnection = { id: string; connectorKey: string };
export type OutboundPayload = Record<string, unknown>;

export async function evaluateOutbound(
  _actor: OutboundActor,
  _connection: OutboundConnection,
  _payload: OutboundPayload,
): Promise<PermissionVerdict> {
  return { kind: 'deny', reason: 'not implemented' };
}
