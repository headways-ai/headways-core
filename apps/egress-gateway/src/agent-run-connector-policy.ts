/** Connector origin and destination policy for the agent execution boundary. */
import { createHash } from 'node:crypto';

/** Reject addresses outside the public internet (private, loopback, link-local, metadata, multicast). */
export function isPublicDestinationAddress(address: string): boolean {
  const normalized = address
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '');
  if (normalized.includes(':')) {
    if (normalized === '::' || normalized === '::1') return false;
    if (
      normalized.startsWith('fe8') ||
      normalized.startsWith('fe9') ||
      normalized.startsWith('fea') ||
      normalized.startsWith('feb')
    ) {
      return false; // link-local fe80::/10
    }
    if (normalized.startsWith('fc') || normalized.startsWith('fd')) return false; // unique local
    if (normalized.startsWith('ff')) return false; // multicast
    if (normalized.startsWith('::ffff:')) {
      return isPublicDestinationAddress(normalized.slice('::ffff:'.length));
    }
    return true;
  }
  const parts = normalized.split('.').map((p) => Number(p));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return false;
  }
  const [a, b] = parts as [number, number, number, number];
  if (a === 0 || a === 10 || a === 127) return false;
  if (a === 100 && b >= 64 && b <= 127) return false;
  if (a === 169 && b === 254) return false;
  if (a === 172 && b >= 16 && b <= 31) return false;
  if (a === 192 && b === 168) return false;
  if (a === 192 && b === 0) return false;
  if (a === 198 && (b === 18 || b === 19)) return false;
  if (a >= 224) return false; // multicast + reserved
  return true;
}

export function isIdentityOrMetadataHost(host: string): boolean {
  const h = host.trim().toLowerCase().replace(/\.$/, '');
  return (
    h === 'metadata.google.internal' ||
    h === 'metadata' ||
    h === 'localhost' ||
    h.endsWith('.localhost') ||
    h === 'instance-data' ||
    h === '169.254.169.254'
  );
}

/** Hosts that may only appear as redirect targets, never as an initial target. */
export function isRedirectOnlyHost(host: string, env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = env.EGRESS_REDIRECT_ONLY_HOSTS?.trim();
  if (!raw) return false;
  return raw
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean)
    .some((pattern) => {
      if (pattern.startsWith('*.')) return host.toLowerCase().endsWith(pattern.slice(1));
      return host.toLowerCase() === pattern;
    });
}

/** Canonical digest of the exact provider request an approval is bound to. */
export function canonicalRequestDigest(req: {
  method: string;
  url: string;
  body?: string | null;
  bodyBase64?: string | null;
}): string {
  let url = req.url;
  try {
    const parsed = new URL(req.url);
    parsed.hash = '';
    url = parsed.toString();
  } catch {
    // keep the raw string; malformed URLs are rejected by the caller
  }
  const body = req.bodyBase64 != null ? `b64:${req.bodyBase64}` : `raw:${req.body ?? ''}`;
  return createHash('sha256').update(`${req.method.toUpperCase()}\n${url}\n${body}`).digest('hex');
}
