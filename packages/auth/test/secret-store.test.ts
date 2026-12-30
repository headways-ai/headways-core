import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  deleteSecret,
  generateDataKey,
  getSecret,
  putSecret,
  type SecretStoreClient,
} from '@headways/auth/secret-store';

type StoredRow = {
  secretRef: string;
  orgId: string;
  ciphertext: string;
  iv: string;
  authTag: string;
  keyVersion: string;
};

const expectedKeyVersion = process.env.CONNECTOR_SECRET_KEY_VERSION ?? 'v1';
let savedKey: string | undefined;

beforeEach(() => {
  savedKey = process.env.CONNECTOR_SECRET_KEY;
  process.env.CONNECTOR_SECRET_KEY = generateDataKey();
});

afterEach(() => {
  if (savedKey === undefined) delete process.env.CONNECTOR_SECRET_KEY;
  else process.env.CONNECTOR_SECRET_KEY = savedKey;
});

/** In-memory fake of the `connection_secrets` table — no DB needed. */
function fakeStore(): SecretStoreClient & { rows: Map<string, StoredRow> } {
  const rows = new Map<string, StoredRow>();
  return {
    rows,
    connectionSecret: {
      create: async ({ data }) => {
        rows.set(data.secretRef, { ...data });
        return data;
      },
      findUnique: async ({ where }) => {
        const row = rows.get(where.secretRef);
        return row ? { ...row } : null;
      },
      delete: async ({ where }) => {
        if (!rows.has(where.secretRef)) throw new Error('not found');
        rows.delete(where.secretRef);
        return {};
      },
    },
  };
}

function rowOf(db: ReturnType<typeof fakeStore>, ref: string): StoredRow {
  const row = db.rows.get(ref);
  if (!row) throw new Error(`missing secret row for ${ref}`);
  return row;
}

function keyBytes(): Buffer {
  return Buffer.from(process.env.CONNECTOR_SECRET_KEY ?? '', 'base64');
}

function encryptRow(orgId: string, secretRef: string, plaintext: string, key: Buffer): StoredRow {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(`${orgId}:${secretRef}`, 'utf8'));
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return {
    secretRef,
    orgId,
    ciphertext: ciphertext.toString('base64'),
    iv: iv.toString('base64'),
    authTag: cipher.getAuthTag().toString('base64'),
    keyVersion: expectedKeyVersion,
  };
}

function decryptRow(row: StoredRow, key: Buffer): string {
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(row.iv, 'base64'), {
    authTagLength: 16,
  });
  decipher.setAAD(Buffer.from(`${row.orgId}:${row.secretRef}`, 'utf8'));
  decipher.setAuthTag(Buffer.from(row.authTag, 'base64'));
  return Buffer.concat([
    decipher.update(Buffer.from(row.ciphertext, 'base64')),
    decipher.final(),
  ]).toString('utf8');
}

describe('connector secret store round-trip', () => {
  it('round-trips a credential: put returns a ref, get returns plaintext', async () => {
    const db = fakeStore();
    const plaintext = 'ya29.super-secret-oauth-token';
    const ref = await putSecret(db, 'org_1', plaintext);
    expect(ref).toMatch(/^sec_/);
    // The pointer is opaque; ciphertext is stored, not the plaintext.
    expect(ref).not.toContain(plaintext);
    expect(JSON.stringify(rowOf(db, ref))).not.toContain(plaintext);
    expect(await getSecret(db, 'org_1', ref)).toBe(plaintext);
  });

  it('round-trips UTF-8 and empty plaintexts', async () => {
    const db = fakeStore();
    for (const plaintext of ['tökén-🔐-秘密', '']) {
      const ref = await putSecret(db, 'org_1', plaintext);
      expect(await getSecret(db, 'org_1', ref)).toBe(plaintext);
    }
  });

  it('uses a fresh ref, IV, and ciphertext on every put', async () => {
    const db = fakeStore();
    const a = await putSecret(db, 'org_1', 'same');
    const b = await putSecret(db, 'org_1', 'same');
    expect(a).not.toBe(b);
    expect(rowOf(db, a).iv).not.toBe(rowOf(db, b).iv);
    expect(rowOf(db, a).ciphertext).not.toBe(rowOf(db, b).ciphertext);
  });

  it('generates random 32-byte base64 data keys', () => {
    const a = generateDataKey();
    const b = generateDataKey();
    expect(Buffer.from(a, 'base64')).toHaveLength(32);
    expect(a).toMatch(/^[A-Za-z0-9+/]{43}=$/);
    expect(a).not.toBe(b);
  });
});

describe('connector secret store envelope format parity', () => {
  it('stores the pinned AES-256-GCM envelope: UUID ref, 12-byte IV, 16-byte tag, org:ref AAD', async () => {
    const db = fakeStore();
    const plaintext = 'ya29.super-secret-oauth-token';
    const ref = await putSecret(db, 'org_1', plaintext);
    const row = rowOf(db, ref);

    expect(ref).toMatch(
      /^sec_[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(row).toMatchObject({
      secretRef: ref,
      orgId: 'org_1',
      keyVersion: expectedKeyVersion,
    });
    expect(row.ciphertext).not.toContain(plaintext);

    const iv = Buffer.from(row.iv, 'base64');
    const authTag = Buffer.from(row.authTag, 'base64');
    const ciphertext = Buffer.from(row.ciphertext, 'base64');
    expect(iv).toHaveLength(12);
    expect(authTag).toHaveLength(16);
    expect(ciphertext).toHaveLength(Buffer.byteLength(plaintext, 'utf8'));

    expect(decryptRow(row, keyBytes())).toBe(plaintext);
  });

  it('decrypts rows produced independently in the pinned envelope format', async () => {
    const db = fakeStore();
    const plaintext = 'pinned-wire-format-token';
    const ref = 'sec_independent_0001';
    db.rows.set(ref, encryptRow('org_1', ref, plaintext, keyBytes()));
    expect(await getSecret(db, 'org_1', ref)).toBe(plaintext);
  });
});

describe('connector secret store isolation and deletion', () => {
  it('does not resolve or delete a ref for a different org', async () => {
    const db = fakeStore();
    const ref = await putSecret(db, 'org_1', 'tok');
    expect(await getSecret(db, 'org_2', ref)).toBeNull();
    await deleteSecret(db, 'org_2', ref);
    // Cross-org delete is a no-op; the owning org still resolves it.
    expect(await getSecret(db, 'org_1', ref)).toBe('tok');
    expect(db.rows.has(ref)).toBe(true);
  });

  it('returns null for an unknown ref and deletes owned secrets idempotently', async () => {
    const db = fakeStore();
    const ref = await putSecret(db, 'org_1', 'tok');
    await deleteSecret(db, 'org_1', ref);
    expect(await getSecret(db, 'org_1', ref)).toBeNull();
    await expect(deleteSecret(db, 'org_1', ref)).resolves.toBeUndefined();
    await expect(deleteSecret(db, 'org_1', 'sec_nope')).resolves.toBeUndefined();
    expect(db.rows.size).toBe(0);
    expect(await getSecret(db, 'org_1', 'sec_nope')).toBeNull();
  });

  it('treats a store delete failure as best-effort', async () => {
    const db = fakeStore();
    const ref = await putSecret(db, 'org_1', 'tok');
    const deleteRow = db.connectionSecret.delete;
    db.connectionSecret.delete = async () => {
      throw new Error('store down');
    };
    try {
      await expect(deleteSecret(db, 'org_1', ref)).resolves.toBeUndefined();
    } finally {
      db.connectionSecret.delete = deleteRow;
    }
  });
});

describe('connector secret store tamper and AAD binding', () => {
  it('binds ciphertext to (orgId, secretRef) so a transplanted row fails to decrypt', async () => {
    const db = fakeStore();
    const ref = await putSecret(db, 'org_1', 'tok');
    const row = rowOf(db, ref);

    const replayedRef = 'sec_replayed';
    db.rows.set(replayedRef, { ...row, secretRef: replayedRef });
    await expect(getSecret(db, 'org_1', replayedRef)).rejects.toThrow();

    db.rows.set(ref, { ...row, orgId: 'org_2' });
    await expect(getSecret(db, 'org_2', ref)).rejects.toThrow();
  });

  it('rejects tampered ciphertext, auth tag, or IV', async () => {
    const db = fakeStore();
    const ref = await putSecret(db, 'org_1', 'tok');
    const original = rowOf(db, ref);

    const tamper = (field: 'ciphertext' | 'authTag' | 'iv') => {
      const bytes = Buffer.from(original[field], 'base64');
      bytes[0] = (bytes[0] ?? 0) ^ 0x01;
      db.rows.set(ref, { ...original, [field]: bytes.toString('base64') });
    };

    for (const field of ['ciphertext', 'authTag', 'iv'] as const) {
      tamper(field);
      await expect(getSecret(db, 'org_1', ref)).rejects.toThrow();
    }
  });
});

describe('connector secret store key handling', () => {
  it('fails closed when the data key is missing on put and get', async () => {
    delete process.env.CONNECTOR_SECRET_KEY;
    const db = fakeStore();
    await expect(putSecret(db, 'org_1', 'x')).rejects.toThrow(/CONNECTOR_SECRET_KEY is not set/);
    expect(db.rows.size).toBe(0);

    process.env.CONNECTOR_SECRET_KEY = generateDataKey();
    const ref = await putSecret(db, 'org_1', 'x');
    delete process.env.CONNECTOR_SECRET_KEY;
    await expect(getSecret(db, 'org_1', ref)).rejects.toThrow(/CONNECTOR_SECRET_KEY is not set/);
  });

  it('rejects a malformed data key that is not base64 for exactly 32 bytes', async () => {
    for (const key of [Buffer.alloc(16), Buffer.alloc(31), Buffer.alloc(33)]) {
      process.env.CONNECTOR_SECRET_KEY = key.toString('base64');
      await expect(putSecret(fakeStore(), 'org_1', 'x')).rejects.toThrow(/exactly 32 bytes/);
    }
  });

  it('fails authentication when the data key rotates to a different key', async () => {
    const db = fakeStore();
    const ref = await putSecret(db, 'org_1', 'tok');
    process.env.CONNECTOR_SECRET_KEY = generateDataKey();
    await expect(getSecret(db, 'org_1', ref)).rejects.toThrow();
  });

  it('refuses to decrypt rows whose key version has no registered key', async () => {
    const db = fakeStore();
    const ref = await putSecret(db, 'org_1', 'tok');
    const row = rowOf(db, ref);
    db.rows.set(ref, { ...row, keyVersion: expectedKeyVersion === 'v2' ? 'v3' : 'v2' });
    await expect(getSecret(db, 'org_1', ref)).rejects.toThrow(
      /No data key registered for key version/,
    );
  });
});
