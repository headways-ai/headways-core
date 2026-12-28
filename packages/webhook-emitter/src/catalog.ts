/** Audit-action → webhook event-type registry (FR-020). Versioned in code; new
 *  audit actions map to new event types without schema change. */
export type RunOrigin =
  | 'api_triggered'
  | 'scheduled'
  | 'source_triggered'
  | 'user_initiated'
  | 'link_triggered';

export type RunContext = {
  orgId: string;
  runId: string;
  routineId: string;
  kind: string;
  eventTriggerId: string | null;
  /** Set on source-to-routine runs; distinguishes a source match from a cron. */
  sourceDocumentId?: string | null;
  apiTrigger: { clientRequestId?: string } | null;
};

const CATALOG: Record<string, { type: string; status: string }> = {
  'run.started': { type: 'run.started', status: 'running' },
  'run.awaiting_input': { type: 'run.awaiting_input', status: 'awaiting_input' },
  'run.completed': { type: 'run.completed', status: 'completed' },
  'run.failed': { type: 'run.failed', status: 'failed' },
  'run.budget_exceeded': { type: 'run.failed', status: 'budget_exceeded' },
  'run.cancelled': { type: 'run.cancelled', status: 'cancelled' },
};

export const WEBHOOK_EVENT_TYPES = [...new Set(Object.values(CATALOG).map((e) => e.type))];

/** null = the audit action produces no webhook event. */
export function mapAuditToEvent(
  action: string,
  ctx: RunContext,
): { type: string; status: string; origin: RunOrigin; requestId?: string } | null {
  const entry = CATALOG[action];
  if (!entry) return null;
  const origin = deriveOrigin(ctx);
  const requestId = ctx.apiTrigger?.clientRequestId;
  return {
    type: entry.type,
    status: entry.status,
    origin,
    ...(requestId ? { requestId } : {}),
  };
}

/** Public origin vocabulary (D20): `user_initiated` is a derived umbrella over
 *  ad-hoc human starts AND routine "Run now" (event_initiated without a firing
 *  trigger); only a real schedule fire is `scheduled`, and a source-item match
 *  is `source_triggered`. */
export function deriveOrigin(
  ctx: Pick<RunContext, 'kind' | 'eventTriggerId' | 'sourceDocumentId'>,
): RunOrigin {
  if (ctx.kind === 'api_triggered') return 'api_triggered';
  if (ctx.kind === 'link_triggered') return 'link_triggered';
  if (ctx.kind === 'event_initiated' && ctx.sourceDocumentId) return 'source_triggered';
  if (ctx.kind === 'event_initiated' && ctx.eventTriggerId) return 'scheduled';
  return 'user_initiated';
}

export type EndpointSubscription = { eventTypes: string[]; originFilters: string[] };

/** eventTypes ∋ type AND (originFilters empty OR ∋ origin) */
export function endpointMatches(
  ep: EndpointSubscription,
  eventType: string,
  origin: RunOrigin,
): boolean {
  if (!ep.eventTypes.includes(eventType)) return false;
  return ep.originFilters.length === 0 || ep.originFilters.includes(origin);
}
