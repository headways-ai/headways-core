export interface OtelDrainConfig {
  enabled: boolean;
  endpointUrl: string;
  encryptedHeaders?: string | null;
  headers?: Record<string, string>;
}

export interface OtelDrainEvent {
  id?: string;
  type?: string;
  timestamp?: string | Date;
  attributes?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface DrainOtelBatchInput {
  config: OtelDrainConfig;
  events: readonly OtelDrainEvent[];
  fetchImpl?: typeof fetch;
  decryptHeaders?: (
    encryptedHeaders: string,
  ) => Record<string, string> | Promise<Record<string, string>>;
  timeoutMs?: number;
}

export type DrainOtelBatchResult =
  | { ok: true; status: number; deliveredCount: number }
  | { ok: false; retryable: boolean; code: string; message: string };

const DEFAULT_TIMEOUT_MS = 10_000;
const LOOPBACK_HOSTNAMES = new Set(['localhost', '127.0.0.1', '::1']);

function isLoopbackHost(hostname: string): boolean {
  const normalized = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  return LOOPBACK_HOSTNAMES.has(normalized);
}

function validateOtelEndpointUrl(
  endpointUrl: string,
): { ok: true; url: URL } | { ok: false; code: string; message: string } {
  let parsed: URL;
  try {
    parsed = new URL(endpointUrl);
  } catch {
    return {
      ok: false,
      code: 'invalid_endpoint',
      message: 'OTLP endpoint URL is invalid',
    };
  }

  if (parsed.username || parsed.password) {
    return {
      ok: false,
      code: 'invalid_endpoint',
      message: 'OTLP endpoint URL cannot contain credentials',
    };
  }

  const loopback = isLoopbackHost(parsed.hostname);
  if (parsed.protocol !== 'https:' && !(loopback && parsed.protocol === 'http:')) {
    return {
      ok: false,
      code: 'insecure_endpoint',
      message: 'OTLP endpoint URL must use HTTPS for non-loopback hosts',
    };
  }

  if (!parsed.hostname || parsed.pathname.includes('..')) {
    return {
      ok: false,
      code: 'invalid_endpoint',
      message: 'OTLP endpoint URL is invalid',
    };
  }

  return { ok: true, url: parsed };
}

function collectSecretValues(headers: Record<string, string>, out: Set<string>): void {
  for (const [name, value] of Object.entries(headers)) {
    const trimmed = value.trim();
    if (!trimmed) continue;
    if (name.toLowerCase() === 'content-type') continue;
    out.add(trimmed);
    const parts = trimmed.split(/\s+/);
    if (parts.length === 2 && parts[1] && parts[1].length >= 4) {
      out.add(parts[1]);
    }
  }
}

function redactSecrets(message: string, secrets: Set<string>): string {
  let sanitized = message;
  const sorted = [...secrets]
    .filter((value) => value.length >= 3)
    .sort((a, b) => b.length - a.length);
  for (const secret of sorted) {
    sanitized = sanitized.split(secret).join('[REDACTED]');
  }
  return sanitized;
}

function toOtlpPayload(events: readonly OtelDrainEvent[]) {
  const nowNs = `${Date.now()}000000`;
  return {
    resourceLogs: [
      {
        resource: {
          attributes: [],
        },
        scopeLogs: [
          {
            scope: {
              name: '@headways/worker',
            },
            logRecords: events.map((event) => {
              const timeUnixNano =
                event.timestamp instanceof Date
                  ? `${event.timestamp.getTime()}000000`
                  : typeof event.timestamp === 'string' && !Number.isNaN(Date.parse(event.timestamp))
                    ? `${Date.parse(event.timestamp)}000000`
                    : nowNs;
              return {
                timeUnixNano,
                body: {
                  stringValue: JSON.stringify(event),
                },
                attributes: [
                  ...(event.id
                    ? [{ key: 'event.id', value: { stringValue: String(event.id) } }]
                    : []),
                  ...(event.type
                    ? [{ key: 'event.type', value: { stringValue: String(event.type) } }]
                    : []),
                ],
              };
            }),
          },
        ],
      },
    ],
  };
}

function isRedirectError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if (/redirect/i.test(error.message)) return true;
  const cause = (error as { cause?: unknown }).cause;
  return cause instanceof Error && /redirect/i.test(cause.message);
}

function isAbortOrTimeoutError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return (
    error.name === 'AbortError' ||
    error.name === 'TimeoutError' ||
    /aborted|timeout|timed out/i.test(error.message)
  );
}

/**
 * Send a batch of events as an OTLP JSON payload to a configured endpoint.
 *
 * Security invariants:
 * - No-op when `config.enabled` is false or `events` is empty.
 * - Requires HTTPS for non-loopback hosts; loopback HTTP is allowed for local/test collectors.
 * - Always sends `redirect: 'error'` and enforces a bounded timeout.
 * - Decrypted and configured auth headers are never echoed in errors or return values.
 */
export async function drainOtelBatch(
  input: DrainOtelBatchInput,
): Promise<DrainOtelBatchResult> {
  const { config, events, fetchImpl, decryptHeaders, timeoutMs } = input;

  if (!config.enabled || events.length === 0) {
    return { ok: true, status: 204, deliveredCount: 0 };
  }

  const endpointCheck = validateOtelEndpointUrl(config.endpointUrl);
  if (!endpointCheck.ok) {
    return {
      ok: false,
      retryable: false,
      code: endpointCheck.code,
      message: endpointCheck.message,
    };
  }

  const headers: Record<string, string> = {
    'content-type': 'application/json',
  };
  const secretValues = new Set<string>();

  if (config.headers) {
    for (const [key, value] of Object.entries(config.headers)) {
      if (key.toLowerCase() === 'content-type') continue;
      headers[key] = value;
    }
    collectSecretValues(config.headers, secretValues);
  }

  if (config.encryptedHeaders) {
    if (!decryptHeaders) {
      return {
        ok: false,
        retryable: false,
        code: 'headers_decrypt_unavailable',
        message: 'OTLP header decryption function is required for encrypted headers',
      };
    }
    let decrypted: Record<string, string>;
    try {
      decrypted = await decryptHeaders(config.encryptedHeaders);
    } catch {
      return {
        ok: false,
        retryable: false,
        code: 'headers_decrypt_failed',
        message: 'failed to decrypt OTLP authentication headers',
      };
    }
    for (const [key, value] of Object.entries(decrypted)) {
      if (key.toLowerCase() === 'content-type') continue;
      headers[key] = value;
    }
    collectSecretValues(decrypted, secretValues);
  }

  const effectiveTimeoutMs =
    typeof timeoutMs === 'number' && Number.isFinite(timeoutMs) && timeoutMs > 0
      ? timeoutMs
      : DEFAULT_TIMEOUT_MS;

  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, effectiveTimeoutMs);

  const transport = fetchImpl ?? globalThis.fetch;
  try {
    const response = await transport(endpointCheck.url.toString(), {
      method: 'POST',
      headers,
      body: JSON.stringify(toOtlpPayload(events)),
      redirect: 'error',
      signal: controller.signal,
    });

    if (response.ok) {
      return {
        ok: true,
        status: response.status,
        deliveredCount: events.length,
      };
    }

    const retryable =
      response.status === 408 || response.status === 429 || response.status >= 500;
    return {
      ok: false,
      retryable,
      code: retryable ? 'http_retryable_error' : 'http_client_error',
      message: `OTLP endpoint returned HTTP ${response.status}`,
    };
  } catch (error) {
    if (timedOut || isAbortOrTimeoutError(error)) {
      return {
        ok: false,
        retryable: true,
        code: 'timeout',
        message: `OTLP export timed out after ${effectiveTimeoutMs}ms`,
      };
    }

    if (isRedirectError(error)) {
      return {
        ok: false,
        retryable: false,
        code: 'redirect_rejected',
        message: 'OTLP export rejected a redirect response',
      };
    }

    const rawMessage = error instanceof Error ? error.message : String(error);
    const sanitized = redactSecrets(rawMessage, secretValues);
    return {
      ok: false,
      retryable: true,
      code: 'network_error',
      message: sanitized || 'OTLP export network error',
    };
  } finally {
    clearTimeout(timer);
  }
}
