import { Agent } from 'undici';
import { resolveSafeUrl } from '@headways/url-guard';
import { signDelivery } from './signature.js';

export type WebhookDeliveryResult =
  | { ok: true; status: number }
  | { ok: false; status?: number; error: string };

/** POST the signed envelope to the endpoint URL. 10s timeout, redirects refused
 *  (a redirect could smuggle a public URL into a private target), URL
 *  re-validated at every send (D8). 2xx = delivered. */
export async function deliverWebhook(args: {
  url: string;
  secret: string;
  eventId: string;
  body: string;
  fetchImpl?: typeof fetch;
}): Promise<WebhookDeliveryResult> {
  let dispatcher: Agent | undefined;
  let url = args.url;
  try {
    // Validate on real sends only; an injected fetch (tests) targets a stub
    // receiver the guard would reject. Save-time validation always applies.
    if (!args.fetchImpl) {
      const safe = await resolveSafeUrl(args.url, { schemeLabel: 'webhook endpoint' });
      url = safe.url.toString();
      dispatcher = new Agent({
        connect: {
          lookup: (_hostname, options, callback) => {
            if (options.all) callback(null, safe.addresses);
            else {
              const address = safe.addresses[0];
              if (!address) callback(new Error('endpoint has no resolved addresses'), '', 0);
              else callback(null, address.address, address.family);
            }
          },
        },
      });
    }
  } catch {
    return { ok: false, error: 'endpoint URL failed safety validation' };
  }
  const headers = signDelivery({
    secret: args.secret,
    body: args.body,
    timestamp: Math.floor(Date.now() / 1000),
    eventId: args.eventId,
  });
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);
  try {
    const fetchImpl = args.fetchImpl ?? fetch;
    const response = await fetchImpl(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: args.body,
      signal: controller.signal,
      redirect: 'error',
      ...(dispatcher ? { dispatcher } : {}),
    } as RequestInit);
    if (response.status >= 200 && response.status < 300)
      return { ok: true, status: response.status };
    return { ok: false, status: response.status, error: 'non-2xx response' };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'delivery failed' };
  } finally {
    clearTimeout(timeout);
    await dispatcher?.close();
  }
}
