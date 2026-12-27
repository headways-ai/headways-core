import { describe, expect, it } from 'vitest';
import { defaultRoleGrants, kbViewVerdict } from './kb-access.js';

describe('defaultRoleGrants', () => {
  it('maps the org default role onto capabilities', () => {
    expect(defaultRoleGrants('viewer', 'view')).toBe(true);
    expect(defaultRoleGrants('viewer', 'comment')).toBe(false);
    expect(defaultRoleGrants('commenter', 'comment')).toBe(true);
    expect(defaultRoleGrants('commenter', 'edit')).toBe(false);
    expect(defaultRoleGrants('editor', 'edit')).toBe(true);
    expect(defaultRoleGrants('editor', 'manage')).toBe(false);
    expect(defaultRoleGrants('owner', 'view')).toBe(false);
    expect(defaultRoleGrants('none', 'view')).toBe(false);
    expect(defaultRoleGrants(null, 'view')).toBe(false);
  });
});

describe('kbViewVerdict', () => {
  const base = { kbId: 'kb-1', userId: 'u-1', organizationId: 'o-1' };

  it('checks view on the KB root folder', async () => {
    const seen: unknown[] = [];
    const verdict = await kbViewVerdict({
      ...base,
      client: {
        checkPermission: async (input: unknown) => {
          seen.push(input);
          return { allowed: true };
        },
      } as never,
      loadDefaultRole: async () => null,
    });
    expect(verdict).toBe('allow');
    expect(seen).toMatchObject([
      {
        resource: { objectType: 'folder', objectId: 'kb-1/root' },
        permission: 'view',
      },
    ]);
  });

  it('fails closed when no SpiceDB client is configured', async () => {
    const verdict = await kbViewVerdict({
      ...base,
      client: null,
      loadDefaultRole: async () => 'editor',
    });
    expect(verdict).toBe('unavailable');
  });

  it('falls back to the Postgres default role when SpiceDB denies', async () => {
    const verdict = await kbViewVerdict({
      ...base,
      client: { checkPermission: async () => ({ allowed: false }) } as never,
      loadDefaultRole: async () => 'commenter',
    });
    expect(verdict).toBe('allow');
  });

  it('denies only when neither arm grants view', async () => {
    const verdict = await kbViewVerdict({
      ...base,
      client: { checkPermission: async () => ({ allowed: false }) } as never,
      loadDefaultRole: async () => 'none',
    });
    expect(verdict).toBe('deny');
  });

  it('reports unavailable when SpiceDB errors and the default role does not cover it', async () => {
    const verdict = await kbViewVerdict({
      ...base,
      client: {
        checkPermission: async () => {
          throw new Error('spicedb down');
        },
      } as never,
      loadDefaultRole: async () => 'none',
    });
    expect(verdict).toBe('unavailable');
  });

  it('allows through the default role even when SpiceDB is unavailable', async () => {
    const verdict = await kbViewVerdict({
      ...base,
      client: {
        checkPermission: async () => {
          throw new Error('spicedb down');
        },
      } as never,
      loadDefaultRole: async () => 'viewer',
    });
    expect(verdict).toBe('allow');
  });
});
