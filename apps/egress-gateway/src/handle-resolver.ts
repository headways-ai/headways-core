/**
 * Resolves an opaque per-run `connection_handle` → its bound claims
 * (runId, connectionId, principal) by verifying the HMAC + TTL (007/T080).
 * The credential itself is resolved later in `forward.ts` after the SpiceDB
 * `use`-check — the handle is an authenticated hint, not the authorization.
 */
import {
  verifyConnectionHandleDetailed,
  connectionHandleSecret,
  type ConnectionHandleVerification,
} from '../../../packages/auth/src/connection-handle.js';

export function resolveConnectionHandle(handle: string): ConnectionHandleVerification {
  return verifyConnectionHandleDetailed(handle, { secret: connectionHandleSecret() });
}
