import {
  BrokerProtocolError,
  runBrokerTurn,
  type BrokerContentBlock,
  type BrokerRunCredential,
  type BrokerToolCall,
  type BrokerToolDefinition,
  type BrokerToolExecutor,
  type BrokerToolOutcome,
  type BrokerUsage,
} from './open-broker-protocol.js';
import type { BudgetTracker } from './budget.js';

export type RoutineLookupPolicy = {
  kind?: string;
  subject?: { kind: string } | null;
  sourceDocumentId?: string | null;
  replayOfRunId?: string | null;
  replayWriteMode?: 'read_only' | 'ask_per_change' | null;
  routineDebugEligible?: boolean;
  debugReadToolsWired?: boolean;
};

export type RoutineLookupEligibility = {
  authoringTools: boolean;
  debugWired: boolean;
  offersListRoutines: boolean;
};

export function routineLookupEligibility(policy: RoutineLookupPolicy): RoutineLookupEligibility {
  const authoringTools = policy.kind === 'user_initiated' || !!policy.subject;
  const debugWired =
    policy.routineDebugEligible === true &&
    policy.debugReadToolsWired === true &&
    policy.replayOfRunId == null &&
    policy.replayWriteMode == null &&
    policy.sourceDocumentId == null &&
    policy.subject?.kind !== 'skill' &&
    (policy.kind === 'user_initiated' || policy.kind === 'routine_builder');
  return { authoringTools, debugWired, offersListRoutines: authoringTools || debugWired };
}

export type RoutineLookup = {
  id: string;
  name: string;
  description: string;
  isOwner: boolean;
};

export type RoutineLookupResult =
  | { ok: true; routines: RoutineLookup[]; truncated?: boolean }
  | { ok: false; error: string };

export type RoutineLookupOptions = { purpose?: 'routine_debug'; signal?: AbortSignal };

export type ListRoutinesFn = (
  query?: string,
  options?: RoutineLookupOptions,
) => Promise<RoutineLookupResult>;

export type RunnerToolContext = { signal?: AbortSignal };

export type RunnerToolHandler = (
  args: Record<string, unknown>,
  context?: RunnerToolContext,
) => Promise<{ content: string; isError?: boolean }>;

export type RunnerToolCatalog = {
  definitions: BrokerToolDefinition[];
  handlers: ReadonlyMap<string, RunnerToolHandler>;
};

const LIST_ROUTINES_DESCRIPTION =
  'Look up existing routines to resolve one the user names (e.g. "the SF weather digest") to ' +
  'its routineId before calling update_routine/finalize_routine_edit/request_routine_review. ' +
  'Pass query as a name substring to filter, or omit it to see the most recently updated ones. ' +
  'Only returns routines you can at least view. If exactly one clearly matches, use its id ' +
  'directly. If several match or none do, ask the user to confirm which one (or for the ' +
  "routine's URL) rather than guessing.";

const LIST_ROUTINES_DEBUG_DESCRIPTION =
  ' In a run-debugging session, use the resolved routineId with list_routine_runs. ' +
  'Only treat a single result as unique after a nonblank name query and a lookup ' +
  'that reports truncated: false; a truncated, unfiltered or missing-completeness ' +
  'lookup is not proof of a unique match. Ask for a narrower routine name when ' +
  'the match is unclear.';

const LIST_ROUTINES_QUERY_DESCRIPTION =
  'Name substring to filter by, e.g. "weather digest". Omit to list recent ones.';

const ROUTINE_DEBUG_LOOKUP_HINTS = {
  ambiguous: 'Several routines match. Ask the user which routine they mean; do not guess.',
  noMatch:
    "No routine matches. Ask the user for the routine's exact name or link; do not guess a routineId.",
  truncated:
    'The list is truncated: more matching routines may exist. Do not treat this as a unique match; ask the user for a narrower routine name.',
  noQuery:
    'A routine was listed, but no name query was given, so uniqueness is unproven. Ask the user to confirm the exact routine name or link (or give a narrower name); do not present this id as a confirmed match.',
  truncationUnconfirmed:
    'A routine was listed, but the lookup did not confirm that the list is complete, so uniqueness is unproven. Ask the user to confirm the exact routine name or link (or give a narrower name); do not present this id as a confirmed match.',
  unique: (id: string) =>
    `Exactly one routine matches. Use ${id} for the routine the person named.`,
};

export function listRoutinesToolDefinition(debugWired: boolean): BrokerToolDefinition {
  return {
    name: 'list_routines',
    description: LIST_ROUTINES_DESCRIPTION + (debugWired ? LIST_ROUTINES_DEBUG_DESCRIPTION : ''),
    input_schema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: LIST_ROUTINES_QUERY_DESCRIPTION },
      },
    },
  };
}

export function createListRoutinesHandler(deps: {
  listRoutines: ListRoutinesFn;
  debugWired: boolean;
}): RunnerToolHandler {
  const list = deps.listRoutines;
  const debugWired = deps.debugWired;

  return async (args, context) => {
    const rawQuery = args.query;
    if (rawQuery !== undefined && typeof rawQuery !== 'string') {
      return { content: 'list_routines failed: query must be a string', isError: true };
    }
    const query = rawQuery;
    const signal = context?.signal;
    const result = debugWired
      ? await list(query, { purpose: 'routine_debug', ...(signal ? { signal } : {}) })
      : await list(query, signal ? { signal } : undefined);
    if (!result.ok) {
      return { content: `list_routines failed: ${result.error}`, isError: true };
    }
    const lines = result.routines.length
      ? result.routines
          .map(
            (routine) =>
              `- ${routine.name} — id=${routine.id}${routine.isOwner ? ' (you own this)' : ''}${routine.description ? `: ${routine.description}` : ''}`,
          )
          .join('\n')
      : '(no matching routines)';
    if (!debugWired) return { content: lines };
    const hasNameQuery = typeof query === 'string' && query.trim().length > 0;
    let hint: string;
    if (result.truncated === true) hint = ROUTINE_DEBUG_LOOKUP_HINTS.truncated;
    else if (result.routines.length === 0) hint = ROUTINE_DEBUG_LOOKUP_HINTS.noMatch;
    else if (result.routines.length > 1) hint = ROUTINE_DEBUG_LOOKUP_HINTS.ambiguous;
    else if (!hasNameQuery) hint = ROUTINE_DEBUG_LOOKUP_HINTS.noQuery;
    else if (result.truncated !== false) hint = ROUTINE_DEBUG_LOOKUP_HINTS.truncationUnconfirmed;
    else hint = ROUTINE_DEBUG_LOOKUP_HINTS.unique(result.routines[0]!.id);
    return { content: `${lines}\n\n${hint}` };
  };
}

export function buildRoutineLookupCatalog(args: {
  policy: RoutineLookupPolicy;
  listRoutines?: ListRoutinesFn;
}): RunnerToolCatalog {
  const { authoringTools, debugWired } = routineLookupEligibility(args.policy);
  const list = args.listRoutines;
  if (!(authoringTools || debugWired) || !list) {
    return { definitions: [], handlers: new Map() };
  }
  return {
    definitions: [listRoutinesToolDefinition(debugWired)],
    handlers: new Map([
      ['list_routines', createListRoutinesHandler({ listRoutines: list, debugWired })],
    ]),
  };
}

export type PermissionResponse = {
  behavior: 'allow' | 'deny' | 'ask';
  updatedInput?: Record<string, unknown> | null;
  message?: string | null;
  actionCardKind?: string | null;
};

export type PermissionCheckArgs = {
  toolName: string;
  input: unknown;
  toolCallSeq: number;
};

export type PermissionClient = {
  check(
    runId: string,
    args: PermissionCheckArgs,
    signal?: AbortSignal,
  ): Promise<PermissionResponse>;
};

export type ApprovalDecision = {
  decision: 'approve' | 'deny' | 'modify';
  updatedInput?: Record<string, unknown>;
  answers?: Record<string, string>;
  userMessage?: string;
};

export type ApprovalRequest = {
  toolName: string;
  input: Record<string, unknown>;
  toolCallSeq: number;
  actionCardKind: string;
};

export type CanUseToolResult = {
  behavior: 'allow' | 'deny';
  updatedInput?: Record<string, unknown>;
  message?: string;
};

export type CanUseToolCallback = (
  toolName: string,
  input: Record<string, unknown>,
) => Promise<CanUseToolResult>;

export function makeCanUseTool(opts: {
  runId: string;
  client: PermissionClient;
  requestApproval?: (args: ApprovalRequest) => Promise<ApprovalDecision>;
  signal?: AbortSignal;
}): CanUseToolCallback {
  let seq = 0;
  return async (toolName, input) => {
    const toolCallSeq = ++seq;
    try {
      const verdict = await opts.client.check(
        opts.runId,
        { toolName, input, toolCallSeq },
        opts.signal,
      );
      if (verdict.behavior === 'ask') {
        if (!opts.requestApproval) {
          return {
            behavior: 'deny',
            message: 'tool requires approval but no input channel is armed',
          };
        }
        const decision = await opts.requestApproval({
          toolName,
          input,
          toolCallSeq,
          actionCardKind: verdict.actionCardKind ?? 'tool_approval',
        });
        if (decision.decision === 'approve' || decision.decision === 'modify') {
          return { behavior: 'allow', updatedInput: decision.updatedInput ?? input };
        }
        return { behavior: 'deny', message: 'denied by user' };
      }
      if (verdict.behavior !== 'allow' && verdict.behavior !== 'deny') {
        return { behavior: 'deny', message: 'permission gate returned an invalid verdict' };
      }
      const out: CanUseToolResult = { behavior: verdict.behavior };
      if (verdict.behavior === 'allow') {
        out.updatedInput = verdict.updatedInput ?? input;
      }
      if (verdict.message != null) out.message = verdict.message;
      return out;
    } catch (e) {
      return {
        behavior: 'deny',
        message: `permission gate unreachable: ${(e as Error).message}`,
      };
    }
  };
}

function isLoopbackHost(hostname: string): boolean {
  return (
    hostname === 'localhost' ||
    hostname === '127.0.0.1' ||
    hostname === '::1' ||
    hostname === '[::1]'
  );
}

function apiBaseUrl(baseUrl: string): string {
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    throw new Error('API endpoint is not a URL');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error('API endpoint must be http(s)');
  }
  if (url.protocol === 'http:' && !isLoopbackHost(url.hostname)) {
    throw new Error('API endpoint must use https outside loopback');
  }
  if (url.username || url.password) {
    throw new Error('API endpoint must not carry URL credentials');
  }
  if (url.search || url.hash) {
    throw new Error('API endpoint must not carry query or fragment');
  }
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
}

export function createHttpPermissionClient(opts: {
  baseUrl: string;
  runJwt: string;
  fetchImpl?: typeof fetch;
}): PermissionClient {
  const base = apiBaseUrl(opts.baseUrl);
  const f = opts.fetchImpl ?? fetch;
  return {
    async check(runId, args, signal) {
      const res = await f(
        `${base}/v1/workspace/runs/${encodeURIComponent(runId)}/permission-check`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${opts.runJwt}`,
          },
          body: JSON.stringify(args),
          signal,
          redirect: 'error',
        },
      );
      if (!res.ok) throw new Error(`permission-check ${res.status}`);
      return (await res.json()) as PermissionResponse;
    },
  };
}

export function createRunRoutineLookupClient(opts: {
  baseUrl: string;
  runJwt: string;
  runId: string;
  fetchImpl?: typeof fetch;
}): ListRoutinesFn {
  const base = apiBaseUrl(opts.baseUrl);
  const f = opts.fetchImpl ?? fetch;
  const url = `${base}/v1/workspace/runs/${encodeURIComponent(opts.runId)}/routines`;
  return async (query, options) => {
    const qs = new URLSearchParams();
    if (query) qs.set('query', query);
    if (options?.purpose === 'routine_debug') qs.set('purpose', 'routine_debug');
    const search = qs.toString();
    const res = await f(url + (search ? `?${search}` : ''), {
      method: 'GET',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${opts.runJwt}`,
      },
      signal: options?.signal,
      redirect: 'error',
    });
    if (res.ok) {
      const json = (await res.json()) as {
        routines: RoutineLookup[];
        truncated?: unknown;
      };
      return {
        ok: true as const,
        routines: json.routines,
        ...(typeof json.truncated === 'boolean' ? { truncated: json.truncated } : {}),
      };
    }
    const body = await res.text().catch(() => '');
    return { ok: false as const, error: body || `list routines failed (${res.status})` };
  };
}

export type ToolTurnRequest = {
  credential: BrokerRunCredential;
  runId: string;
  catalog: RunnerToolCatalog;
  permission: PermissionClient;
  requestApproval?: (args: ApprovalRequest) => Promise<ApprovalDecision>;
  prompt?: string;
  messages?: Array<{ role: 'user' | 'assistant'; content: unknown }>;
  system?: string;
  maxTokens?: number;
  maxTurns?: number;
  /**
   * Optional per-run budget tracker. When provided, the runner checks the
   * tracker before each broker exchange and after recording each exchange's
   * token usage, so a pre-exceeded or newly crossed budget stops the loop
   * before further tool execution or broker exchanges.
   */
  budget?: BudgetTracker;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  onTextDelta?: (text: string) => void;
  onToolUse?: (call: BrokerToolCall) => void;
};

export type ToolTurnResult = {
  content: BrokerContentBlock[];
  stopReason: string | null;
  usage: BrokerUsage;
  toolOutcomes: BrokerToolOutcome[];
  turns: number;
};

export type RoutineLookupTurnRequest = Omit<ToolTurnRequest, 'catalog'> & {
  policy: RoutineLookupPolicy;
  listRoutines?: ListRoutinesFn;
};

export class RunnerToolTurnError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'RunnerToolTurnError';
    this.code = code;
  }
}

/**
 * Raised when a caller-supplied budget tracker is already at or over its cap,
 * or crosses the cap after an exchange's usage is recorded. The terminal
 * values mirror the pinned dispatcher's budget stop contract: teardown status
 * `budget_exceeded` with `cancellationReason: 'budget'`.
 */
export class RunnerBudgetExceededError extends RunnerToolTurnError {
  readonly totalUsd: number;
  readonly remainingUsd: number;
  readonly stopStatus = 'budget_exceeded' as const;
  readonly cancellationReason = 'budget' as const;

  constructor(totalUsd: number, remainingUsd: number) {
    super(
      'RUNNER_BUDGET_EXCEEDED',
      `run budget exceeded: totalUsd=${totalUsd}, remainingUsd=${remainingUsd}`,
    );
    this.name = 'RunnerBudgetExceededError';
    this.totalUsd = totalUsd;
    this.remainingUsd = remainingUsd;
  }
}

const DEFAULT_MAX_TURNS = 8;

function abortError(): BrokerProtocolError {
  return new BrokerProtocolError('BROKER_ABORTED', 'broker exchange was aborted');
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw abortError();
}

function raceAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(abortError());
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(abortError());
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (error) => {
        signal.removeEventListener('abort', onAbort);
        reject(error);
      },
    );
  });
}

function addUsage(total: BrokerUsage, usage: BrokerUsage): void {
  total.input_tokens += usage.input_tokens;
  total.output_tokens += usage.output_tokens;
  if (usage.cache_creation_input_tokens !== undefined) {
    total.cache_creation_input_tokens =
      (total.cache_creation_input_tokens ?? 0) + usage.cache_creation_input_tokens;
  }
  if (usage.cache_read_input_tokens !== undefined) {
    total.cache_read_input_tokens =
      (total.cache_read_input_tokens ?? 0) + usage.cache_read_input_tokens;
  }
}

export async function runToolTurn(request: ToolTurnRequest): Promise<ToolTurnResult> {
  const maxTurns = request.maxTurns ?? DEFAULT_MAX_TURNS;
  if (!Number.isSafeInteger(maxTurns) || maxTurns < 1) {
    throw new RunnerToolTurnError(
      'RUNNER_MAX_TURNS_INVALID',
      'maxTurns must be a positive integer',
    );
  }

  const messages = request.messages
    ? request.messages.map((message) => ({ ...message }))
    : request.prompt !== undefined
      ? [{ role: 'user' as const, content: request.prompt }]
      : [];

  const canUseTool = makeCanUseTool({
    runId: request.runId,
    client: request.permission,
    requestApproval: request.requestApproval,
    signal: request.signal,
  });
  const handlers = request.catalog.handlers;
  const budget = request.budget;
  let turns = 0;

  const executeToolCall: BrokerToolExecutor = async (call) => {
    throwIfAborted(request.signal);
    if (turns >= maxTurns) {
      return { behavior: 'deny', message: 'tool execution is not available at the turn limit' };
    }
    const decision = await raceAbort(canUseTool(call.name, call.input), request.signal);
    throwIfAborted(request.signal);
    if (decision.behavior !== 'allow') {
      return { behavior: 'deny', message: decision.message ?? 'tool use was denied' };
    }
    const handler = handlers.get(call.name);
    if (!handler) {
      return { behavior: 'deny', message: 'no handler is registered for this tool' };
    }
    try {
      const handled = await raceAbort(
        Promise.resolve().then(() =>
          handler(decision.updatedInput ?? call.input, { signal: request.signal }),
        ),
        request.signal,
      );
      throwIfAborted(request.signal);
      return { behavior: 'allow', content: handled.content, isError: handled.isError === true };
    } catch (error) {
      if (request.signal?.aborted) throw abortError();
      if (error instanceof BrokerProtocolError) throw error;
      return {
        behavior: 'allow',
        content: `tool handler failed: ${error instanceof Error ? error.message : String(error)}`,
        isError: true,
      };
    }
  };

  // Budget-tracked runs must see an exchange's usage before any tool call
  // returned by that exchange runs. The broker protocol executes tools before
  // returning usage, so the tracked path passes a side-effect-free executor to
  // runBrokerTurn and replays the tool calls here after budget accounting.
  const deferToolExecution: BrokerToolExecutor = () => ({
    behavior: 'deny',
    message: 'tool execution is deferred until the exchange budget is checked',
  });

  const advertisedTools = new Set(request.catalog.definitions.map((definition) => definition.name));

  const executeDeferredToolCalls = async (
    content: BrokerContentBlock[],
  ): Promise<BrokerToolOutcome[]> => {
    const outcomes: BrokerToolOutcome[] = [];
    for (const block of content) {
      if (block.type !== 'tool_use') continue;
      if (typeof (block as { id?: unknown }).id !== 'string') continue;
      const call = block as BrokerToolCall;
      request.onToolUse?.(call);
      if (!advertisedTools.has(call.name)) {
        outcomes.push({
          id: call.id,
          name: call.name,
          behavior: 'deny',
          content: 'tool was not advertised for this run',
          isError: true,
        });
        continue;
      }
      const decision = await executeToolCall(call);
      if (decision.behavior === 'deny') {
        outcomes.push({
          id: call.id,
          name: call.name,
          behavior: 'deny',
          content: decision.message,
          isError: true,
        });
        continue;
      }
      outcomes.push({
        id: call.id,
        name: call.name,
        behavior: 'allow',
        content: decision.content,
        isError: decision.isError === true,
      });
    }
    return outcomes;
  };

  const assertBudgetAvailable = (): void => {
    if (budget?.isExceeded()) {
      throw new RunnerBudgetExceededError(budget.totalUsd(), budget.remainingUsd());
    }
  };

  const usage: BrokerUsage = { input_tokens: 0, output_tokens: 0 };
  const toolOutcomes: BrokerToolOutcome[] = [];

  while (turns < maxTurns) {
    throwIfAborted(request.signal);
    assertBudgetAvailable();
    turns += 1;
    const result = await runBrokerTurn({
      credential: request.credential,
      messages,
      system: request.system,
      tools: request.catalog.definitions,
      maxTokens: request.maxTokens,
      signal: request.signal,
      fetchImpl: request.fetchImpl,
      onTextDelta: request.onTextDelta,
      onToolUse: budget ? undefined : request.onToolUse,
      executeTool: budget ? deferToolExecution : executeToolCall,
    });
    addUsage(usage, result.usage);
    if (budget) {
      // Same token mapping as the pinned dispatcher: Anthropic cache-creating
      // tokens are write tokens, cache-reading tokens are read tokens.
      budget.add({
        tokensInput: result.usage.input_tokens,
        tokensOutput: result.usage.output_tokens,
        tokensCacheRead: result.usage.cache_read_input_tokens,
        tokensCacheWrite: result.usage.cache_creation_input_tokens,
      });
      assertBudgetAvailable();
    }
    const exchangeOutcomes = budget
      ? await executeDeferredToolCalls(result.content)
      : result.toolOutcomes;
    toolOutcomes.push(...exchangeOutcomes);
    if (exchangeOutcomes.length === 0) {
      return { content: result.content, stopReason: result.stopReason, usage, toolOutcomes, turns };
    }

    const outcomesById = new Map(exchangeOutcomes.map((outcome) => [outcome.id, outcome]));
    const toolResults: Array<Record<string, unknown>> = [];
    for (const block of result.content) {
      if (block.type !== 'tool_use') continue;
      const toolUse = block as { id: string };
      const outcome = outcomesById.get(toolUse.id);
      if (!outcome) {
        toolResults.push({
          type: 'tool_result',
          tool_use_id: toolUse.id,
          content: 'tool result missing',
          is_error: true,
        });
        continue;
      }
      toolResults.push({
        type: 'tool_result',
        tool_use_id: outcome.id,
        content: outcome.content,
        is_error: outcome.isError,
      });
    }
    messages.push({ role: 'assistant', content: result.content });
    messages.push({ role: 'user', content: toolResults });
  }

  throw new RunnerToolTurnError(
    'RUNNER_TURN_LIMIT',
    `broker turn limit (${maxTurns}) reached with pending tool results`,
  );
}

export async function runRoutineLookupTurn(
  request: RoutineLookupTurnRequest,
): Promise<ToolTurnResult> {
  const { policy, listRoutines, ...rest } = request;
  return runToolTurn({
    ...rest,
    catalog: buildRoutineLookupCatalog({ policy, listRoutines }),
  });
}
