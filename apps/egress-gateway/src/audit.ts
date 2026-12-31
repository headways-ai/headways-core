/** Audit log emitter for egress decisions. */
export async function audit(event: {
  action: string;
  allowed: boolean;
  orgId?: string | null;
  runId?: string | null;
  assignmentId?: string | null;
  connectionId?: string | null;
  outboundActionId?: string | null;
  code?: string;
  reason?: string;
}): Promise<void> {
  // eslint-disable-next-line no-console
  console.log(
    JSON.stringify({
      level: event.allowed ? 'info' : 'warn',
      msg: 'egress.decision',
      time: new Date().toISOString(),
      action: event.action,
      allowed: event.allowed,
      ...(event.orgId ? { org_id: event.orgId } : {}),
      ...(event.runId ? { run_id: event.runId } : {}),
      ...(event.assignmentId ? { assignment_id: event.assignmentId } : {}),
      ...(event.connectionId ? { connection_id: event.connectionId } : {}),
      ...(event.outboundActionId ? { outbound_action_id: event.outboundActionId } : {}),
      ...(event.code ? { code: event.code } : {}),
      ...(event.reason ? { reason: event.reason } : {}),
    }),
  );
}

/**
 * Connection-level audit for the CONNECT proxy. One structured line per tunnel
 * attempt — the destination host + verdict. The proxy is transport-blind, so it
 * sees neither the token nor the payload. `sandboxId` is attributed from the
 * verified per-sandbox Proxy-Authorization ticket (RM14 B); absent in
 * NetworkPolicy-only mode.
 */
export function auditProxyConnect(event: {
  host: string;
  port: number;
  allowed: boolean;
  reason?: string;
  sandboxId?: string;
}): void {
  // eslint-disable-next-line no-console
  console.log(
    JSON.stringify({
      level: event.allowed ? 'info' : 'warn',
      msg: 'egress.proxy_connect',
      time: new Date().toISOString(),
      host: event.host,
      port: event.port,
      allowed: event.allowed,
      ...(event.reason ? { reason: event.reason } : {}),
      ...(event.sandboxId ? { sandbox_id: event.sandboxId } : {}),
    }),
  );
}
