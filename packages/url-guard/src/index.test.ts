import { afterAll, describe, expect, it, vi } from 'vitest';
import { assertSafeUrl, isPrivateAddressPublic, UnsafeUrlError, validateUrl } from './index.js';

const realLookup = (await import('node:dns/promises')).lookup;
const lookupMock = vi.hoisted(() => vi.fn());
vi.mock('node:dns/promises', () => ({
  lookup: (...args: unknown[]) => lookupMock(...args),
}));

afterAll(() => {
  lookupMock.mockImplementation(realLookup);
});

const resolveTo = (addresses: { address: string }[]) => lookupMock.mockResolvedValue(addresses);

describe('validateUrl', () => {
  it('accepts public HTTPS urls', () => {
    expect(validateUrl('https://example.com/hook').hostname).toBe('example.com');
  });

  it('rejects http without the localhost exception', () => {
    expect(() => validateUrl('http://example.com/hook')).toThrow(UnsafeUrlError);
  });

  it('rejects credentials in the URL', () => {
    expect(() => validateUrl('https://user:pass@example.com/hook')).toThrow(UnsafeUrlError);
  });

  it('rejects non-https even for non-local hosts with exception flag', () => {
    expect(() => validateUrl('http://example.com', { allowInsecureLocalhost: true })).toThrow(
      UnsafeUrlError,
    );
  });

  it('allows http localhost with the exception flag', () => {
    expect(validateUrl('http://localhost:4318/v1/logs', { allowInsecureLocalhost: true })).toBeTruthy();
    expect(
      validateUrl('http://127.0.0.1:4318', { allowInsecureLocalhost: true }),
    ).toBeTruthy();
  });
});

describe('assertSafeUrl DNS resolution', () => {
  it('accepts a DNS name resolving to public addresses', async () => {
    resolveTo([{ address: '93.184.216.34' }]);
    await expect(assertSafeUrl('https://example.com/hook')).resolves.toBeTruthy();
  });

  it('rejects DNS resolving to a private v4 address', async () => {
    resolveTo([{ address: '10.1.2.3' }]);
    await expect(assertSafeUrl('https://example.com/hook')).rejects.toThrow(UnsafeUrlError);
  });

  it('rejects DNS resolving to a private v6 address', async () => {
    resolveTo([{ address: 'fd00::1' }]);
    await expect(assertSafeUrl('https://example.com/hook')).rejects.toThrow(UnsafeUrlError);
  });

  it('rejects CGNAT (100.64/10) and benchmarking (198.18/15) ranges', () => {
    expect(isPrivateAddressPublic('100.64.0.1')).toBe(true);
    expect(isPrivateAddressPublic('100.127.255.255')).toBe(true);
    expect(isPrivateAddressPublic('198.18.0.1')).toBe(true);
    expect(isPrivateAddressPublic('198.19.255.255')).toBe(true);
    expect(isPrivateAddressPublic('100.128.0.1')).toBe(false);
    expect(isPrivateAddressPublic('198.20.0.1')).toBe(false);
  });

  it('rejects private IPv4-mapped IPv6 addresses in dotted and hexadecimal forms', () => {
    expect(isPrivateAddressPublic('::ffff:127.0.0.1')).toBe(true);
    expect(isPrivateAddressPublic('::ffff:7f00:1')).toBe(true);
    expect(isPrivateAddressPublic('::ffff:a00:101')).toBe(true);
    expect(isPrivateAddressPublic('::ffff:5db8:d822')).toBe(false);
  });

  it('rejects localhost-resolving-to-private without exception', async () => {
    resolveTo([{ address: '127.0.0.1' }]);
    await expect(assertSafeUrl('http://localhost:8080')).rejects.toThrow(UnsafeUrlError);
  });

  it('rejects mixed public+private resolution', async () => {
    resolveTo([{ address: '93.184.216.34' }, { address: '192.168.1.5' }]);
    await expect(assertSafeUrl('https://example.com/hook')).rejects.toThrow(UnsafeUrlError);
  });
});
