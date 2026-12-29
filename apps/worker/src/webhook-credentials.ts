import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

const ALGORITHM = 'aes-256-gcm';
const KEY_ENV = 'CREDENTIAL_ENCRYPTION_KEY';
const KEY_PATTERN = /^[0-9a-f]{64}$/i;

export class WebhookCredentialConfigurationError extends Error {
  constructor() {
    super('CREDENTIAL_ENCRYPTION_KEY must be a 64-character hex string supplying 32 bytes');
    this.name = 'WebhookCredentialConfigurationError';
  }
}

/** One fixed message and no cause: a decrypt failure must not reveal a mode. */
export class WebhookCredentialDecryptError extends Error {
  constructor() {
    super('credential unavailable');
    this.name = 'WebhookCredentialDecryptError';
  }
}

function credentialKey(): Buffer {
  const hex = process.env[KEY_ENV];
  if (!hex || !KEY_PATTERN.test(hex)) throw new WebhookCredentialConfigurationError();
  return Buffer.from(hex, 'hex');
}

/** Fail before the drain reads or claims any row; the operator supplies the key. */
export function assertWebhookCredentialConfiguration(): void {
  credentialKey();
}

/** Pinned webhook secret at-rest format: base64url(iv_hex:tag_hex:cipher_hex). */
export function encryptWebhookEndpointSecret(plaintext: string): string {
  const key = credentialKey();
  const iv = randomBytes(12);
  const cipher = createCipheriv(ALGORITHM, key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.from(
    `${iv.toString('hex')}:${tag.toString('hex')}:${ciphertext.toString('hex')}`,
  ).toString('base64url');
}

export function decryptWebhookEndpointSecret(encoded: string): string {
  const key = credentialKey();
  try {
    const parts = Buffer.from(encoded, 'base64url').toString('utf8').split(':');
    if (parts.length !== 3) throw new WebhookCredentialDecryptError();
    const [ivHex, tagHex, cipherHex] = parts as [string, string, string];
    const decipher = createDecipheriv(ALGORITHM, key, Buffer.from(ivHex, 'hex'), {
      authTagLength: 16,
    });
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    return Buffer.concat([
      decipher.update(Buffer.from(cipherHex, 'hex')),
      decipher.final(),
    ]).toString('utf8');
  } catch (err) {
    if (err instanceof WebhookCredentialDecryptError) throw err;
    throw new WebhookCredentialDecryptError();
  }
}
