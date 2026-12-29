/**
 * Bounded broker-protocol prerequisite for an open AgentBackend.
 *
 * This is not an agent loop. It performs exactly one Anthropic
 * Messages-compatible streaming exchange against the run-scoped model broker
 * at `${credential.baseUrl}/v1/messages`, using only the run-issued credential
 * for destination and authentication. There is no environment fallback,
 * redirect following, retry, or alternate endpoint.
 *
 * If the broker returns a tool_use block, this module surfaces it and asks the
 * caller's injected executor for a decision. A deny is refused; an allow is
 * relayed with the executor's explicit text result. It never advertises tools
 * the caller did not provide and never runs a local tool itself. Persistent
 * sessions, warm spares, the built-in tool host, and default runner wiring
 * remain separate decisions.
 */

export type BrokerRunCredential = {
  /** Broker base URL from the run-issued model credential, e.g. .../v1/model-gateway. */
  baseUrl: string | null;
  /** Run-issued bearer credential. The sole source of broker auth. */
  apiKey: string;
  /** Model selected by the broker/run credential. */
  model: string;
};

export type BrokerToolDefinition = {
  name: string;
  description?: string;
  input_schema: Record<string, unknown>;
};

export type BrokerUsage = {
  input_tokens: number;
  output_tokens: number;
  cache_creation_input_tokens?: number;
  cache_read_input_tokens?: number;
};

export type BrokerContentBlock =
  | { type: 'text'; text: string }
  | { type: 'tool_use'; id: string; name: string; input: Record<string, unknown> }
  | { type: string; [key: string]: unknown };

export type BrokerToolCall = {
  id: string;
  name: string;
  input: Record<string, unknown>;
};

export type BrokerToolRefusal = {
  id: string;
  name: string;
  behavior: 'deny';
  message: string;
};

export type BrokerToolExecutionResult =
  | { behavior: 'deny'; message: string }
  | { behavior: 'allow'; content: string; isError?: boolean };

export type BrokerToolExecutor = (
  call: BrokerToolCall,
) => Promise<BrokerToolExecutionResult> | BrokerToolExecutionResult;

export type BrokerToolOutcome = {
  id: string;
  name: string;
  behavior: 'allow' | 'deny';
  content: string;
  isError: boolean;
};

export type BrokerTurnRequest = {
  credential: BrokerRunCredential;
  prompt?: string;
  messages?: Array<{ role: 'user' | 'assistant'; content: unknown }>;
  system?: string;
  /** Tools explicitly provided by the caller. Omitted → no tools field is sent. */
  tools?: BrokerToolDefinition[];
  maxTokens?: number;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  /** Deny-only injection point for negotiation/refusal tests. Never executes local tools. */
  executeTool?: BrokerToolExecutor;
  onTextDelta?: (text: string) => void;
  onToolUse?: (call: BrokerToolCall) => void;
};

export type BrokerTurnResult = {
  content: BrokerContentBlock[];
  stopReason: string | null;
  usage: BrokerUsage;
  toolRefusals: BrokerToolRefusal[];
  toolOutcomes: BrokerToolOutcome[];
};

export class BrokerProtocolError extends Error {
  readonly code: string;
  readonly status?: number;

  constructor(code: string, message: string, status?: number) {
    super(message);
    this.name = 'BrokerProtocolError';
    this.code = code;
    this.status = status;
  }
}

function fail(code: string, message: string, status?: number): never {
  throw new BrokerProtocolError(code, message, status);
}

function isLoopbackHost(hostname: string): boolean {
  return (
    hostname === 'localhost' ||
    hostname === '127.0.0.1' ||
    hostname === '::1' ||
    hostname === '[::1]'
  );
}

function endpointFor(credential: BrokerRunCredential): string {
  const raw = credential.baseUrl?.trim() ?? '';
  if (!raw) fail('BROKER_ENDPOINT_MISSING', 'run credential has no model broker endpoint');
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    fail('BROKER_ENDPOINT_INVALID', 'run credential model broker endpoint is not a URL');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    fail('BROKER_ENDPOINT_INVALID', 'run credential model broker endpoint must be http(s)');
  }
  if (url.protocol === 'http:' && !isLoopbackHost(url.hostname)) {
    fail('BROKER_ENDPOINT_INSECURE', 'plain HTTP broker endpoints are allowed only on loopback');
  }
  if (url.username || url.password) {
    fail('BROKER_ENDPOINT_INVALID', 'broker endpoint must not carry URL credentials');
  }
  if (url.search || url.hash || raw.includes('?') || raw.includes('#')) {
    fail('BROKER_ENDPOINT_INVALID', 'broker endpoint must not carry query or fragment');
  }
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}/v1/messages`;
}

function mergeUsage(target: BrokerUsage, source: unknown): void {
  if (source === null || typeof source !== 'object' || Array.isArray(source)) {
    fail('BROKER_USAGE_INVALID', 'broker usage must be an object');
  }
  const record = source as Record<string, unknown>;
  for (const key of [
    'input_tokens',
    'output_tokens',
    'cache_creation_input_tokens',
    'cache_read_input_tokens',
  ] as const) {
    const value = record[key];
    if (value === undefined) continue;
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
      fail('BROKER_USAGE_INVALID', `usage.${key} must be a non-negative safe integer`);
    }
    target[key] = value;
  }
}

type ToolUseBlock = Extract<BrokerContentBlock, { type: 'tool_use' }>;

function isToolUseBlock(block: BrokerContentBlock): block is ToolUseBlock {
  return block.type === 'tool_use' && typeof (block as { id?: unknown }).id === 'string';
}

type PartialBlock = {
  block: BrokerContentBlock;
  inputJson?: string;
};

const RUN_BUDGET_EXCEEDED_MARKER = 'HEADWAYS_RUN_BUDGET_EXCEEDED';
const ERROR_BODY_LIMIT_BYTES = 64 * 1024;
const ERROR_BODY_DEADLINE_MS = 1_000;

async function hasRunBudgetMarker(response: Response): Promise<boolean> {
  if (response.status !== 403 || !response.body) return false;
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let text = '';
  try {
    const expired = new Promise<'expired'>((resolve) => {
      timer = setTimeout(() => resolve('expired'), ERROR_BODY_DEADLINE_MS);
    });
    while (text.length < ERROR_BODY_LIMIT_BYTES) {
      const read = await Promise.race([reader.read(), expired]);
      if (read === 'expired' || read.done) break;
      text += decoder.decode(read.value, { stream: true });
      if (text.includes(RUN_BUDGET_EXCEEDED_MARKER)) return true;
    }
    text += decoder.decode();
    return text.includes(RUN_BUDGET_EXCEEDED_MARKER);
  } finally {
    if (timer) clearTimeout(timer);
    try {
      await reader.cancel();
    } catch {
      // Body cleanup is best-effort; the status is the error.
    }
    reader.releaseLock();
  }
}

export async function runBrokerTurn(request: BrokerTurnRequest): Promise<BrokerTurnResult> {
  const endpoint = endpointFor(request.credential);
  if (!request.credential.apiKey) {
    fail('BROKER_CREDENTIAL_MISSING', 'run credential has no broker API credential');
  }
  if (!request.credential.model) {
    fail('BROKER_CREDENTIAL_MISSING', 'run credential has no broker model');
  }
  const messages =
    request.messages ??
    (request.prompt !== undefined ? [{ role: 'user', content: request.prompt }] : []);
  if (messages.length === 0) {
    fail('BROKER_PROMPT_MISSING', 'a prompt or messages are required for a broker turn');
  }

  const body: Record<string, unknown> = {
    model: request.credential.model,
    max_tokens: request.maxTokens ?? 1024,
    stream: true,
    messages,
  };
  if (request.system) body.system = request.system;
  if (request.tools && request.tools.length > 0) body.tools = request.tools;

  const fetchImpl = request.fetchImpl ?? fetch;
  let response: Response;
  try {
    response = await fetchImpl(endpoint, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'text/event-stream',
        authorization: `Bearer ${request.credential.apiKey}`,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify(body),
      signal: request.signal,
      redirect: 'error',
    });
  } catch (error) {
    if (request.signal?.aborted) {
      fail('BROKER_ABORTED', 'broker exchange was aborted');
    }
    throw error;
  }

  if (!response.ok) {
    if (response.status === 403 && (await hasRunBudgetMarker(response))) {
      fail(
        'BROKER_BUDGET_EXCEEDED',
        'model broker rejected the turn: run budget exceeded',
        response.status,
      );
    }
    try {
      await response.body?.cancel();
    } catch {
      // Body cleanup is best-effort; the status is the error.
    }
    fail('BROKER_HTTP_ERROR', `model broker returned HTTP ${response.status}`, response.status);
  }
  if (!response.body) {
    fail('BROKER_STREAM_MISSING', 'model broker returned no response stream');
  }

  const usage: BrokerUsage = { input_tokens: 0, output_tokens: 0 };
  const refusals: BrokerToolRefusal[] = [];
  const outcomes: BrokerToolOutcome[] = [];
  const partials = new Map<number, PartialBlock>();
  const finalized = new Map<number, BrokerContentBlock>();
  let stopReason: string | null = null;
  let sawMessageStop = false;

  const advertised = new Set((request.tools ?? []).map((tool) => tool.name));

  async function finishToolUse(block: Extract<BrokerContentBlock, { type: 'tool_use' }>) {
    const call: BrokerToolCall = { id: block.id, name: block.name, input: block.input };
    request.onToolUse?.(call);

    if (!advertised.has(block.name)) {
      const message = 'tool was not advertised for this run';
      refusals.push({ id: block.id, name: block.name, behavior: 'deny', message });
      outcomes.push({
        id: block.id,
        name: block.name,
        behavior: 'deny',
        content: message,
        isError: true,
      });
      return;
    }

    if (request.executeTool) {
      const decision = await request.executeTool(call);
      if (decision?.behavior === 'deny') {
        refusals.push({
          id: block.id,
          name: block.name,
          behavior: 'deny',
          message: decision.message,
        });
        outcomes.push({
          id: block.id,
          name: block.name,
          behavior: 'deny',
          content: decision.message,
          isError: true,
        });
        return;
      }
      if (decision?.behavior === 'allow' && typeof decision.content === 'string') {
        outcomes.push({
          id: block.id,
          name: block.name,
          behavior: 'allow',
          content: decision.content,
          isError: decision.isError === true,
        });
        return;
      }
      fail(
        'BROKER_TOOL_EXECUTION_UNSUPPORTED',
        'executeTool must return a deny message or an allowed text result',
      );
    }

    const message = 'tool execution is not enabled in this broker protocol slice';
    refusals.push({
      id: block.id,
      name: block.name,
      behavior: 'deny',
      message,
    });
    outcomes.push({
      id: block.id,
      name: block.name,
      behavior: 'deny',
      content: message,
      isError: true,
    });
  }

  let phase: 'before' | 'streaming' | 'delta' | 'stopped' = 'before';

  async function processEvent(eventName: string, payload: Record<string, any>): Promise<void> {
    const type = typeof payload.type === 'string' ? payload.type : eventName;
    if (type === 'error') {
      fail('BROKER_STREAM_ERROR', 'model broker reported a stream error');
    }
    if (type === 'ping') return;
    if (phase === 'stopped') {
      fail('BROKER_SSE_ORDER', 'model broker sent data after message_stop');
    }
    if (type === 'message_start') {
      if (phase !== 'before') fail('BROKER_SSE_ORDER', 'model broker sent a second message_start');
      if (
        payload.message === null ||
        typeof payload.message !== 'object' ||
        payload.message.usage === null ||
        typeof payload.message.usage !== 'object' ||
        Array.isArray(payload.message.usage)
      ) {
        fail('BROKER_USAGE_INVALID', 'message_start is missing usage');
      }
      mergeUsage(usage, payload.message.usage);
      phase = 'streaming';
      return;
    }
    if (phase === 'delta') {
      if (type === 'message_stop') {
        if (partials.size > 0) {
          fail('BROKER_SSE_ORDER', 'message_stop with unfinished content blocks');
        }
        sawMessageStop = true;
        phase = 'stopped';
        return;
      }
      fail('BROKER_SSE_ORDER', 'model broker sent data after message_delta');
    }
    if (phase !== 'streaming') {
      fail('BROKER_SSE_ORDER', 'model broker sent an event before message_start');
    }
    if (type === 'content_block_start') {
      const index = Number(payload.index);
      if (!Number.isInteger(index) || index < 0) {
        fail('BROKER_SSE_ORDER', 'content block index must be a non-negative integer');
      }
      if (partials.has(index) || finalized.has(index)) {
        fail('BROKER_SSE_ORDER', 'model broker reused a content block index');
      }
      const incoming = payload.content_block ?? {};
      if (incoming.type === 'text') {
        partials.set(index, {
          block: { type: 'text', text: typeof incoming.text === 'string' ? incoming.text : '' },
        });
      } else if (incoming.type === 'tool_use') {
        partials.set(index, {
          block: {
            type: 'tool_use',
            id: String(incoming.id ?? ''),
            name: String(incoming.name ?? ''),
            input: {},
          },
          inputJson: '',
        });
      } else {
        partials.set(index, { block: incoming as BrokerContentBlock });
      }
      return;
    }
    if (type === 'content_block_delta') {
      const index = Number(payload.index);
      const partial = partials.get(index);
      const delta = payload.delta ?? {};
      if (!partial) fail('BROKER_SSE_ORDER', 'content block delta for an unstarted block');
      if (delta.type === 'text_delta' && partial.block.type === 'text') {
        const text = typeof delta.text === 'string' ? delta.text : '';
        partial.block.text += text;
        request.onTextDelta?.(text);
      } else if (delta.type === 'input_json_delta' && partial.block.type === 'tool_use') {
        partial.inputJson = (partial.inputJson ?? '') + String(delta.partial_json ?? '');
      }
      return;
    }
    if (type === 'content_block_stop') {
      const index = Number(payload.index);
      const partial = partials.get(index);
      if (!partial) fail('BROKER_SSE_ORDER', 'content block stop for an unstarted block');
      const block = partial.block;
      if (block.type === 'tool_use') {
        const raw = (partial.inputJson ?? '').trim();
        if (raw) {
          let parsed: unknown;
          try {
            parsed = JSON.parse(raw);
          } catch {
            fail('BROKER_TOOL_INPUT_INVALID', 'tool_use input was not valid JSON');
          }
          if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
            fail('BROKER_TOOL_INPUT_INVALID', 'tool_use input must be a JSON object');
          }
          block.input = parsed as Record<string, unknown>;
        }
      }
      finalized.set(index, block);
      partials.delete(index);
      return;
    }
    if (type === 'message_delta') {
      if (typeof payload.delta?.stop_reason !== 'string') {
        fail('BROKER_SSE_ORDER', 'message_delta is missing stop_reason');
      }
      if (
        payload.usage === null ||
        typeof payload.usage !== 'object' ||
        Array.isArray(payload.usage)
      ) {
        fail('BROKER_USAGE_INVALID', 'message_delta is missing usage');
      }
      if (partials.size > 0) {
        fail('BROKER_SSE_ORDER', 'message_delta before content block_stop');
      }
      stopReason = payload.delta.stop_reason;
      mergeUsage(usage, payload.usage);
      phase = 'delta';
      return;
    }
    if (type === 'message_stop') {
      if (partials.size > 0) {
        fail('BROKER_SSE_ORDER', 'message_stop with unfinished content blocks');
      }
      sawMessageStop = true;
      phase = 'stopped';
      return;
    }
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let streamFailed = false;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer = (buffer + decoder.decode(value, { stream: true })).replace(/\r\n/g, '\n');
      let separator = buffer.indexOf('\n\n');
      while (separator >= 0) {
        const block = buffer.slice(0, separator);
        buffer = buffer.slice(separator + 2);
        const lines = block.split('\n');
        let eventName = '';
        const data: string[] = [];
        for (const line of lines) {
          if (line.startsWith('event:')) eventName = line.slice('event:'.length).trim();
          else if (line.startsWith('data:')) data.push(line.slice('data:'.length).trimStart());
        }
        if (data.length > 0) {
          let payload: any;
          try {
            payload = JSON.parse(data.join('\n'));
          } catch {
            fail('BROKER_SSE_INVALID', 'model broker sent an invalid SSE payload');
          }
          await processEvent(eventName, payload);
        }
        separator = buffer.indexOf('\n\n');
      }
      if (request.signal?.aborted) fail('BROKER_ABORTED', 'broker exchange was aborted');
    }
  } catch (error) {
    streamFailed = true;
    if (request.signal?.aborted) fail('BROKER_ABORTED', 'broker exchange was aborted');
    throw error;
  } finally {
    if (streamFailed) {
      try {
        await reader.cancel();
      } catch {
        // Best-effort response cleanup on an error path.
      }
    }
    reader.releaseLock();
  }

  if (!sawMessageStop) {
    fail('BROKER_STREAM_INCOMPLETE', 'model broker stream ended before message_stop');
  }
  if (partials.size > 0) {
    fail('BROKER_STREAM_INCOMPLETE', 'model broker stream left a content block unfinished');
  }
  if (stopReason === null) {
    fail('BROKER_STREAM_INCOMPLETE', 'model broker stream had no stop_reason');
  }

  const content = [...finalized.entries()].sort(([a], [b]) => a - b).map(([, block]) => block);
  for (const block of content) {
    if (isToolUseBlock(block)) await finishToolUse(block);
  }

  return {
    content,
    stopReason,
    usage,
    toolRefusals: refusals,
    toolOutcomes: outcomes,
  };
}
