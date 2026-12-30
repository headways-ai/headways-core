import { afterAll, describe, expect, it } from 'vitest';
import {
  assertWebhookCredentialConfiguration,
  decryptWebhookEndpointSecret,
  encryptWebhookEndpointSecret,
  WebhookCredentialConfigurationError,
  WebhookCredentialDecryptError,
} from './webhook-credentials.js';

const KEY_A = 'a'.repeat(64);
const KEY_B = 'b'.repeat(64);
const KEY_PINNED = '11'.repeat(32);
const SECRET = 'test-webhook-signing-secret-0123456789abcdef';
// Generated with the pinned packages/db/src/crypto.ts AES-256-GCM format and KEY_PINNED.
const PINNED_CIPHERTEXT =
  'ZmNmNTczYjc0OTJkNzc2ZWM3ZDgwYTU4Ojg5YjkzZWNiNjVlMGFiMzdkMDBhMmJjMThjMTJlYjk1OmUwMzA5MDE3MmY5ZmM4ZTZjZDQxYjA4MzZlMWJlNjFiYjRlOGU0NDcwNjI5NDE5YTA1NzFlMTQwZTQ4NzJiNWNkYWQ5MGQ2OGE3NDEwNDQ4MGNmYzQ3ZTM';
const KEY_MESSAGE = 'CREDENTIAL_ENCRYPTION_KEY must be a 64-character hex string supplying 32 bytes';
const DECRYPT_MESSAGE = 'credential unavailable';

const originalKey = process.env.CREDENTIAL_ENCRYPTION_KEY;

afterAll(() => {
  if (originalKey === undefined) delete process.env.CREDENTIAL_ENCRYPTION_KEY;
  else process.env.CREDENTIAL_ENCRYPTION_KEY = originalKey;
});

function withKey<T>(keyHex: string | null, fn: () => T): T {
  if (keyHex === null) delete process.env.CREDENTIAL_ENCRYPTION_KEY;
  else process.env.CREDENTIAL_ENCRYPTION_KEY = keyHex;
  try {
    return fn();
  } finally {
    if (originalKey === undefined) delete process.env.CREDENTIAL_ENCRYPTION_KEY;
    else process.env.CREDENTIAL_ENCRYPTION_KEY = originalKey;
  }
}

function reencode(encoded: string, edit: (parts: string[]) => string[]): string {
  const parts = Buffer.from(encoded, 'base64url').toString('utf8').split(':');
  return Buffer.from(edit(parts).join(':')).toString('base64url');
}

function flipFirstHex(hex: string): string {
  return (hex[0] === '0' ? '1' : '0') + hex.slice(1);
}

function captureError(fn: () => unknown): unknown {
  try {
    fn();
  } catch (err) {
    return err;
  }
  return undefined;
}

describe('webhook credential configuration', () => {
  it('accepts a 64-character hex operator key', () => {
    expect(withKey(KEY_A, () => captureError(assertWebhookCredentialConfiguration))).toBeUndefined();
  });

  const badKeys: Array<[string, string | null]> = [
    ['a missing key', null],
    ['an empty key', ''],
    ['a short key', 'abc'],
    ['a non-hex key', 'z'.repeat(64)],
    ['a key with an extra character', `${'a'.repeat(64)}0`],
  ];

  it.each(badKeys)('rejects %s with the configuration error', (_label, key) => {
    for (const call of [
      assertWebhookCredentialConfiguration,
      () => encryptWebhookEndpointSecret(SECRET),
      () => decryptWebhookEndpointSecret(PINNED_CIPHERTEXT),
    ]) {
      const thrown = withKey(key, () => captureError(call));
      expect(thrown).toBeInstanceOf(WebhookCredentialConfigurationError);
      expect((thrown as Error).message).toBe(KEY_MESSAGE);
    }
  });
});

describe('webhook credential AES-256-GCM encryption', () => {
  it('round-trips a secret with the operator key', () => {
    const encrypted = withKey(KEY_A, () => encryptWebhookEndpointSecret(SECRET));
    expect(encrypted).not.toContain(SECRET);
    expect(withKey(KEY_A, () => decryptWebhookEndpointSecret(encrypted))).toBe(SECRET);
  });

  it('uses the pinned base64url(iv_hex:tag_hex:cipher_hex) format with a fresh IV per call', () => {
    const first = withKey(KEY_A, () => encryptWebhookEndpointSecret(SECRET));
    const second = withKey(KEY_A, () => encryptWebhookEndpointSecret(SECRET));
    expect(second).not.toBe(first);
    for (const encrypted of [first, second]) {
      const parts = Buffer.from(encrypted, 'base64url').toString('utf8').split(':');
      expect(parts).toHaveLength(3);
      expect(parts[0]).toMatch(/^[0-9a-f]{24}$/);
      expect(parts[1]).toMatch(/^[0-9a-f]{32}$/);
      expect(parts[2]).toMatch(/^[0-9a-f]+$/);
    }
  });

  it('decrypts the pinned AES-256-GCM ciphertext with the operator key', () => {
    expect(withKey(KEY_PINNED, () => decryptWebhookEndpointSecret(PINNED_CIPHERTEXT))).toBe(SECRET);
  });

  it('round-trips every value shape, including an empty secret', () => {
    for (const value of ['', 'whsec_abc123', 'unicode-✓-secret']) {
      const encrypted = withKey(KEY_A, () => encryptWebhookEndpointSecret(value));
      expect(withKey(KEY_A, () => decryptWebhookEndpointSecret(encrypted))).toBe(value);
    }
  });
});

describe('webhook credential decrypt failure handling', () => {
  let encrypted: string;

  function tamperedCiphertext(): Array<[string, () => string]> {
    return [
      [
        'a modified auth tag',
        () => reencode(encrypted, ([iv, tag, ct]) => [iv!, flipFirstHex(tag!), ct!]),
      ],
      [
        'a modified ciphertext',
        () => reencode(encrypted, ([iv, tag, ct]) => [iv!, tag!, flipFirstHex(ct!)]),
      ],
      ['a modified IV', () => reencode(encrypted, ([iv, tag, ct]) => [flipFirstHex(iv!), tag!, ct!])],
      [
        'a truncated auth tag',
        () => reencode(encrypted, ([iv, tag, ct]) => [iv!, tag!.slice(0, 8), ct!]),
      ],
      ['an empty IV', () => reencode(encrypted, ([, tag, ct]) => ['', tag!, ct!])],
      ['the wrong part count', () => reencode(encrypted, (parts) => parts.slice(0, 2))],
      ['input that is not base64url', () => '%%%'],
    ];
  }

  it('rejects tampering and malformed input with the same generic error', () => {
    encrypted = withKey(KEY_A, () => encryptWebhookEndpointSecret(SECRET));
    for (const [label, make] of tamperedCiphertext()) {
      const thrown = withKey(KEY_A, () => captureError(() => decryptWebhookEndpointSecret(make())));
      expect(thrown, label).toBeInstanceOf(WebhookCredentialDecryptError);
      expect((thrown as Error).message, label).toBe(DECRYPT_MESSAGE);
      expect((thrown as Error).cause, label).toBeUndefined();
    }
  });

  it('rejects the wrong key with the same generic error', () => {
    const value = withKey(KEY_A, () => encryptWebhookEndpointSecret(SECRET));
    const thrown = withKey(KEY_B, () => captureError(() => decryptWebhookEndpointSecret(value)));
    expect(thrown).toBeInstanceOf(WebhookCredentialDecryptError);
    expect((thrown as Error).message).toBe(DECRYPT_MESSAGE);
    expect((thrown as Error).cause).toBeUndefined();
  });
});
