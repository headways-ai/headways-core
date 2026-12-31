import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import {
  canonicalRequestDigest,
  isIdentityOrMetadataHost,
  isPublicDestinationAddress,
  isRedirectOnlyHost,
} from './agent-run-connector-policy.js';

const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex');

afterEach(() => {
  delete process.env.EGRESS_REDIRECT_ONLY_HOSTS;
});

describe('isPublicDestinationAddress', () => {
  it('accepts public IPv4 and IPv6 unicast addresses', () => {
    for (const address of [
      '93.184.216.34',
      '8.8.8.8',
      '1.1.1.1',
      '223.255.255.255',
      '2606:2800:220:1:248:1893:25c8:1946',
      '2001:4860:4860::8888',
      '[2606:2800:220:1:248:1893:25c8:1946]',
      ' 93.184.216.34 ',
      '2606:2800:220:1:248:1893:25C8:1946',
    ]) {
      expect(isPublicDestinationAddress(address), address).toBe(true);
    }
  });

  it('rejects loopback, private, CGNAT, link-local, metadata and multicast IPv4 ranges', () => {
    for (const address of [
      '0.0.0.0',
      '0.1.2.3',
      '10.0.0.1',
      '10.255.255.255',
      '100.64.0.1',
      '100.127.255.255',
      '127.0.0.1',
      '127.255.255.255',
      '169.254.0.1',
      '169.254.169.254',
      '172.16.0.1',
      '172.31.255.255',
      '192.0.0.1',
      '192.0.2.1',
      '192.168.0.1',
      '198.18.0.1',
      '198.19.255.255',
      '224.0.0.1',
      '239.255.255.255',
      '240.0.0.1',
      '255.255.255.255',
    ]) {
      expect(isPublicDestinationAddress(address), address).toBe(false);
    }
  });

  it('classifies addresses at the IPv4 range boundaries', () => {
    for (const address of [
      '100.63.255.255',
      '100.128.0.1',
      '169.253.255.255',
      '169.255.0.1',
      '172.15.255.255',
      '172.32.0.1',
      '192.167.255.255',
      '192.1.0.1',
      '198.17.0.1',
      '198.20.0.1',
    ]) {
      expect(isPublicDestinationAddress(address), address).toBe(true);
    }
  });

  it('rejects malformed and non-IP inputs', () => {
    for (const address of [
      '',
      '   ',
      'localhost',
      '93.184.216',
      '93.184.216.34.5',
      '93.184.216.256',
      '93.184.216.-1',
      '93.184.216.abc',
      '256.0.0.1',
    ]) {
      expect(isPublicDestinationAddress(address), address).toBe(false);
    }
  });

  it('rejects IPv6 loopback, unspecified, link-local, unique-local and multicast', () => {
    for (const address of [
      '::',
      '[::]',
      '::1',
      '[::1]',
      'fe80::1',
      'FE80::1',
      'fe90::1',
      'fea0::1',
      'febf::1',
      'fc00::1',
      'fdff::1',
      'ff02::1',
      'FF00::1',
    ]) {
      expect(isPublicDestinationAddress(address), address).toBe(false);
    }
  });

  it('recursively classifies dotted IPv4-mapped IPv6 addresses', () => {
    expect(isPublicDestinationAddress('::ffff:93.184.216.34')).toBe(true);
    expect(isPublicDestinationAddress('::FFFF:93.184.216.34')).toBe(true);
    for (const address of [
      '::ffff:127.0.0.1',
      '::ffff:10.0.0.1',
      '::ffff:169.254.169.254',
      '::ffff:192.168.1.1',
      '::ffff:0.0.0.0',
    ]) {
      expect(isPublicDestinationAddress(address), address).toBe(false);
    }
  });
});

describe('isIdentityOrMetadataHost', () => {
  it('recognizes identity, metadata and loopback host names', () => {
    for (const host of [
      'metadata.google.internal',
      'METADATA.GOOGLE.INTERNAL',
      'metadata.google.internal.',
      'metadata',
      'localhost',
      'LOCALHOST',
      'service.localhost',
      'instance-data',
      '169.254.169.254',
      ' localhost. ',
    ]) {
      expect(isIdentityOrMetadataHost(host), host).toBe(true);
    }
  });

  it('does not match lookalike or ordinary provider hosts', () => {
    for (const host of [
      'gmail.googleapis.com',
      'localhost.example.com',
      'notlocalhost',
      'metadata.google.internal.example.com',
      '169.254.169.253',
      '10.0.0.1',
      '',
    ]) {
      expect(isIdentityOrMetadataHost(host), host).toBe(false);
    }
  });
});

describe('isRedirectOnlyHost', () => {
  it('matches exact hosts and wildcard subdomains case-insensitively', () => {
    const env = {
      EGRESS_REDIRECT_ONLY_HOSTS: 'cdn.example.com, *.Files.Example.COM',
    } as NodeJS.ProcessEnv;
    expect(isRedirectOnlyHost('cdn.example.com', env)).toBe(true);
    expect(isRedirectOnlyHost('CDN.Example.com', env)).toBe(true);
    expect(isRedirectOnlyHost('a.files.example.com', env)).toBe(true);
    expect(isRedirectOnlyHost('deep.a.files.example.com', env)).toBe(true);
    expect(isRedirectOnlyHost('files.example.com', env)).toBe(false);
    expect(isRedirectOnlyHost('badfiles.example.com', env)).toBe(false);
  });

  it('returns false when the setting is absent or blank', () => {
    expect(isRedirectOnlyHost('cdn.example.com', {} as NodeJS.ProcessEnv)).toBe(false);
    expect(
      isRedirectOnlyHost('cdn.example.com', {
        EGRESS_REDIRECT_ONLY_HOSTS: '',
      } as NodeJS.ProcessEnv),
    ).toBe(false);
    expect(
      isRedirectOnlyHost('cdn.example.com', {
        EGRESS_REDIRECT_ONLY_HOSTS: '  ,  ',
      } as NodeJS.ProcessEnv),
    ).toBe(false);
  });

  it('reads EGRESS_REDIRECT_ONLY_HOSTS from process.env by default', () => {
    process.env.EGRESS_REDIRECT_ONLY_HOSTS = 'redirect.example.com';
    expect(isRedirectOnlyHost('redirect.example.com')).toBe(true);
    expect(isRedirectOnlyHost('other.example.com')).toBe(false);
  });
});

describe('canonicalRequestDigest', () => {
  it('hashes method, fragment-free URL and raw body deterministically', () => {
    expect(canonicalRequestDigest({ method: 'GET', url: 'https://x/a', body: 'b' })).toBe(
      'e37a7e082fc0d9db65ddb90cfb71bb203babffbaf0a6fb3d32db24bb2f656fe7',
    );
    expect(canonicalRequestDigest({ method: 'get', url: 'https://x/a#frag', body: 'b' })).toBe(
      'e37a7e082fc0d9db65ddb90cfb71bb203babffbaf0a6fb3d32db24bb2f656fe7',
    );
    expect(canonicalRequestDigest({ method: 'GET', url: 'https://x/a', body: 'b' })).toBe(
      sha256('GET\nhttps://x/a\nraw:b'),
    );
    expect(canonicalRequestDigest({ method: 'GET', url: 'https://x/a' })).toBe(
      'a2af3a38a5066d29638e03350d7aa9d8871355deeb56dbd6af79357242312659',
    );
    expect(canonicalRequestDigest({ method: 'GET', url: 'https://x/a', body: null })).toBe(
      'a2af3a38a5066d29638e03350d7aa9d8871355deeb56dbd6af79357242312659',
    );
  });

  it('keeps query parameters and prefers base64 bodies over raw bodies', () => {
    expect(
      canonicalRequestDigest({ method: 'POST', url: 'https://x/a?q=1', bodyBase64: 'YQ==' }),
    ).toBe('428bcd457722c2491978c2bb55a0b5b9daa5ef37e1a340c8aedf7e17724d12f0');
    expect(
      canonicalRequestDigest({
        method: 'POST',
        url: 'https://x/a?q=1',
        body: 'a',
        bodyBase64: 'YQ==',
      }),
    ).toBe('428bcd457722c2491978c2bb55a0b5b9daa5ef37e1a340c8aedf7e17724d12f0');
    expect(canonicalRequestDigest({ method: 'POST', url: 'https://x/a?q=1', body: 'a' })).not.toBe(
      canonicalRequestDigest({ method: 'POST', url: 'https://x/a?q=1', bodyBase64: 'YQ==' }),
    );
    expect(canonicalRequestDigest({ method: 'GET', url: 'https://x/a?q=2' })).not.toBe(
      canonicalRequestDigest({ method: 'GET', url: 'https://x/a?q=1' }),
    );
  });

  it('keeps malformed URLs as raw strings and always returns 64 hex characters', () => {
    expect(canonicalRequestDigest({ method: 'GET', url: 'not a url' })).toBe(
      'd1ac70b6137790fe6d4fc0562d71678d7ba0b5a39fbc76df72e789cc38983478',
    );
    for (const req of [
      { method: 'GET', url: 'https://x/a' },
      { method: 'DELETE', url: 'https://x/a#frag', bodyBase64: 'YQ==' },
      { method: 'post', url: 'not a url', body: 'b' },
    ]) {
      expect(canonicalRequestDigest(req)).toMatch(/^[0-9a-f]{64}$/);
    }
  });
});
