/**
 * Connector credential secret store.
 *
 * Credentials are held as a `secret_ref` pointer in `Connection`, with the
 * ciphertext stored SEPARATELY in `connection_secrets`. Plaintext is only ever
 * produced by `getSecret()`, which by contract is called ONLY in the egress
 * gateway and the connector dispatch worker — never in the API request handler,
 * the web client, or a sandbox.
 *
 * Envelope encryption: AES-256-GCM with a 32-byte data key. The GCM auth tag is
 * bound to `(orgId, secretRef)` via AAD, so a row transplanted under a different
 * ref/org fails to decrypt. In dev the key comes from `CONNECTOR_SECRET_KEY`
 * (base64, 32 bytes); in prod the same interface is backed by KMS (swap
 * `loadDataKey`). Never log plaintext, the key, or the iv.
 */
import { randomBytes, createCipheriv, createDecipheriv, randomUUID } from 'node:crypto';

const ALGO = 'aes-256-gcm';
// Version stamped on new rows; getSecret refuses rows it has no key for, which
// is the seam for key rotation (register the old version's key during rollover).
const KEY_VERSION = process.env.CONNECTOR_SECRET_KEY_VERSION ?? 'v1';

export type SecretStoreClient = {
  connectionSecret: {
    create: (args: { data: SecretRow }) => Promise<unknown>;
    findUnique: (args: { where: { secretRef: string } }) => Promise<SecretRow | null>;
    delete: (args: { where: { secretRef: string } }) => Promise<unknown>;
  };
};

type SecretRow = {
  secretRef: string;
  orgId: string;
  ciphertext: string;
  iv: string;
  authTag: string;
  keyVersion: string;
};

function loadDataKey(version: string): Buffer {
  if (version !== KEY_VERSION) {
    throw new Error(
      `No data key registered for key version '${version}'; cannot decrypt this secret.`,
    );
  }
  const b64 = process.env.CONNECTOR_SECRET_KEY;
  if (!b64) {
    throw new Error(
      'CONNECTOR_SECRET_KEY is not set; the connector secret store cannot encrypt/decrypt.',
    );
  }
  const key = Buffer.from(b64, 'base64');
  if (key.length !== 32) {
    throw new Error('CONNECTOR_SECRET_KEY must be base64 for exactly 32 bytes (AES-256).');
  }
  return key;
}

/** Bind ciphertext to its identity so a row can't be replayed under another ref/org. */
function aad(orgId: string, secretRef: string): Buffer {
  return Buffer.from(`${orgId}:${secretRef}`, 'utf8');
}

/** Generate a fresh 32-byte data key, base64 — convenience for dev/env setup. */
export function generateDataKey(): string {
  return randomBytes(32).toString('base64');
}

/**
 * Encrypt `plaintext` and persist it under a new `secret_ref`. Returns the
 * pointer to store on `Connection.secretRef`. Safe to call from the connect flow
 * (it never returns plaintext).
 */
export async function putSecret(
  db: SecretStoreClient,
  orgId: string,
  plaintext: string,
): Promise<string> {
  const key = loadDataKey(KEY_VERSION);
  const iv = randomBytes(12);
  const secretRef = `sec_${randomUUID()}`;
  const cipher = createCipheriv(ALGO, key, iv);
  cipher.setAAD(aad(orgId, secretRef));
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  await db.connectionSecret.create({
    data: {
      secretRef,
      orgId,
      ciphertext: ciphertext.toString('base64'),
      iv: iv.toString('base64'),
      authTag: authTag.toString('base64'),
      keyVersion: KEY_VERSION,
    },
  });
  return secretRef;
}

/**
 * Resolve a `secret_ref` to plaintext, scoped to `orgId`. CONTRACT: call only in
 * the egress gateway and the connector dispatch worker. Returns null if the ref
 * is unknown or belongs to another org.
 */
export async function getSecret(
  db: SecretStoreClient,
  orgId: string,
  secretRef: string,
): Promise<string | null> {
  const row = await db.connectionSecret.findUnique({ where: { secretRef } });
  if (!row || row.orgId !== orgId) return null;
  const key = loadDataKey(row.keyVersion);
  const decipher = createDecipheriv(ALGO, key, Buffer.from(row.iv, 'base64'), {
    authTagLength: 16,
  });
  decipher.setAAD(aad(row.orgId, row.secretRef));
  decipher.setAuthTag(Buffer.from(row.authTag, 'base64'));
  const plaintext = Buffer.concat([
    decipher.update(Buffer.from(row.ciphertext, 'base64')),
    decipher.final(),
  ]);
  return plaintext.toString('utf8');
}

/** Delete a stored secret (on connection revoke / relink). Idempotent. */
export async function deleteSecret(
  db: SecretStoreClient,
  orgId: string,
  secretRef: string,
): Promise<void> {
  const row = await db.connectionSecret.findUnique({ where: { secretRef } });
  if (!row || row.orgId !== orgId) return;
  await db.connectionSecret.delete({ where: { secretRef } }).catch(() => undefined);
}
