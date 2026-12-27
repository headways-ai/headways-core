/**
 * PermissionVerdict — canonical discriminated union returned by every
 * permission check.
 */
import { z } from 'zod';

export const permissionVerdictSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('allow_direct') }),
  z.object({ kind: z.literal('redirect_to_draft'), reason: z.string() }),
  z.object({ kind: z.literal('deny'), reason: z.string() }),
]);

export type PermissionVerdict = z.infer<typeof permissionVerdictSchema>;
