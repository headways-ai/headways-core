import type { SpiceDbClient } from './spicedb.js';

/** Mirrors Prisma's `KbRole`; this package can't import it without a cycle. */
export type KbDefaultRole = 'none' | 'viewer' | 'commenter' | 'editor' | 'owner';

export type KbCapability = 'view' | 'edit' | 'comment' | 'manage';

/** The default role is Postgres-only, so callers must OR it with the SpiceDB check. */
export function defaultRoleGrants(
  defaultOrgRole: KbDefaultRole | null | undefined,
  permission: KbCapability,
): boolean {
  switch (defaultOrgRole) {
    case 'none':
    case null:
    case undefined:
    case 'owner':
      return false;
    case 'viewer':
      return permission === 'view';
    case 'commenter':
      return permission === 'view' || permission === 'comment';
    case 'editor':
      return permission === 'view' || permission === 'comment' || permission === 'edit';
  }
}

export type KbViewVerdict = 'allow' | 'deny' | 'unavailable';

/** Callers must have already verified active org membership. */
export async function kbViewVerdict(args: {
  client: SpiceDbClient | null;
  kbId: string;
  userId: string;
  organizationId: string;
  loadDefaultRole: (
    kbId: string,
    organizationId: string,
  ) => Promise<KbDefaultRole | null | undefined>;
}): Promise<KbViewVerdict> {
  if (!args.client) return 'unavailable';

  let errored = false;
  try {
    const verdict = await args.client.checkPermission({
      resource: { objectType: 'folder', objectId: `${args.kbId}/root` },
      permission: 'view',
      subject: { object: { objectType: 'user', objectId: args.userId } },
    });
    if (verdict.allowed) return 'allow';
  } catch {
    errored = true;
  }

  try {
    const defaultOrgRole = await args.loadDefaultRole(args.kbId, args.organizationId);
    if (defaultRoleGrants(defaultOrgRole, 'view')) return 'allow';
  } catch {
    return 'unavailable';
  }
  return errored ? 'unavailable' : 'deny';
}
