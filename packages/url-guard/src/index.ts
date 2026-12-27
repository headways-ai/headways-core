import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

export class UnsafeUrlError extends Error {}

function isPrivateAddress(address: string): boolean {
  const normalized = address.toLowerCase();
  if (isIP(normalized) === 6 && normalized.startsWith('::ffff:')) {
    const mapped = normalized.slice(7);
    if (isIP(mapped) === 4) return isPrivateAddress(mapped);
    const groups = mapped.split(':');
    if (groups.length === 2 && groups.every((group) => /^[\da-f]{1,4}$/.test(group))) {
      const high = Number.parseInt(groups[0]!, 16);
      const low = Number.parseInt(groups[1]!, 16);
      return isPrivateAddress(
        `${high >> 8}.${high & 0xff}.${low >> 8}.${low & 0xff}`,
      );
    }
  }
  if (normalized === '::1' || normalized === '::') return true;
  if (normalized.startsWith('fc') || normalized.startsWith('fd') || /^fe[89ab]/.test(normalized))
    return true;
  const octets = normalized.split('.').map(Number);
  if (octets.length !== 4 || octets.some((octet) => !Number.isInteger(octet))) return false;
  const first = octets[0] ?? -1;
  const second = octets[1] ?? -1;
  return (
    first === 10 ||
    first === 127 ||
    first === 0 ||
    (first === 100 && second >= 64 && second <= 127) ||
    (first === 169 && second === 254) ||
    (first === 172 && second >= 16 && second <= 31) ||
    (first === 192 && second === 168) ||
    (first === 198 && (second === 18 || second === 19))
  );
}

export function isPrivateAddressPublic(address: string): boolean {
  return isPrivateAddress(address);
}

export function validateUrl(
  endpointUrl: string,
  opts: { allowInsecureLocalhost?: boolean; schemeLabel?: string } = {},
): URL {
  const label = opts.schemeLabel ?? 'endpoint';
  const url = new URL(endpointUrl);
  const hostname = url.hostname.replace(/^\[|\]$/g, '');
  const local = ['localhost', '127.0.0.1', '::1'].includes(hostname);
  if (url.username || url.password) throw new UnsafeUrlError(`${label} cannot contain URL credentials`);
  if (url.protocol !== 'https:') {
    if (!(opts.allowInsecureLocalhost && local && url.protocol === 'http:'))
      throw new UnsafeUrlError(`${label} must use HTTPS without URL credentials`);
  }
  if (!hostname || url.pathname.includes('..')) throw new UnsafeUrlError(`invalid ${label}`);
  return url;
}

export async function assertSafeUrl(
  endpointUrl: string,
  opts: { allowInsecureLocalhost?: boolean; schemeLabel?: string } = {},
): Promise<URL> {
  return (await resolveSafeUrl(endpointUrl, opts)).url;
}

export async function resolveSafeUrl(
  endpointUrl: string,
  opts: { allowInsecureLocalhost?: boolean; schemeLabel?: string } = {},
): Promise<{ url: URL; addresses: Array<{ address: string; family: number }> }> {
  const url = validateUrl(endpointUrl, opts);
  const hostname = url.hostname.replace(/^\[|\]$/g, '');
  const local = ['localhost', '127.0.0.1', '::1'].includes(hostname);
  const addresses = await lookup(hostname, { all: true });
  if (!local || !opts.allowInsecureLocalhost) {
    if (addresses.some(({ address }) => isPrivateAddress(address)))
      throw new UnsafeUrlError(`${opts.schemeLabel ?? 'endpoint'} resolves to a private address`);
  }
  return { url, addresses };
}
