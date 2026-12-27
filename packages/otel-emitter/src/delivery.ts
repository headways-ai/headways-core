import { gzip } from 'node:zlib';
import { promisify } from 'node:util';
import { classifyDeliveryError, type DeliveryFailureKind } from './outbox.js';
import { assertSafeOtelEndpoint } from './endpoint.js';
import { encodeProtobuf, type OtlpEnvelope } from './otlp/index.js';

const gzipAsync = promisify(gzip);

export type DeliveryResult =
  | { ok: true; status: number }
  | { ok: false; kind: DeliveryFailureKind; error: string; status?: number };

export async function postOtlp(
  baseUrl: string,
  signal: 'logs' | 'traces' | 'metrics',
  envelope: OtlpEnvelope,
  authHeaderName: string,
  authHeaderValue: string,
  fetchImpl: typeof fetch = fetch,
): Promise<DeliveryResult> {
  let url: URL;
  try {
    url =
      fetchImpl === fetch
        ? await assertSafeOtelEndpoint(baseUrl, process.env.NODE_ENV !== 'production')
        : new URL(baseUrl);
  } catch {
    return { ok: false, kind: 'CONFIG', error: 'endpoint configuration error' };
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);
  try {
    const body = await gzipAsync(encodeProtobuf(envelope));
    const response = await fetchImpl(`${url.toString().replace(/\/$/, '')}/v1/${signal}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-protobuf',
        'content-encoding': 'gzip',
        [authHeaderName]: authHeaderValue,
      },
      body,
      signal: controller.signal,
      redirect: 'error',
    });
    clearTimeout(timeout);
    if (response.ok) return { ok: true, status: response.status };
    const error = `OTLP endpoint returned ${response.status}`;
    return {
      ok: false,
      kind: classifyDeliveryError(Object.assign(new Error(error), { status: response.status })),
      error,
      status: response.status,
    };
  } catch (error) {
    clearTimeout(timeout);
    const kind = classifyDeliveryError(error);
    return {
      ok: false,
      kind,
      error:
        kind === 'CONFIG'
          ? 'endpoint configuration error'
          : kind === 'OUTAGE'
            ? 'endpoint unavailable'
            : 'delivery failed',
    };
  }
}
