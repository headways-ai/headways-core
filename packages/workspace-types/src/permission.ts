/**
 * Canonical PermissionVerdict shape shared across api, web, worker,
 * agent-runner, egress-gateway. Mirror of @headways/agent-permission's
 * `verdict.ts` — duplicated here to avoid a cross-package import cycle.
 */
import { z } from 'zod';

export const permissionVerdictSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('allow_direct') }),
  z.object({ kind: z.literal('redirect_to_draft'), reason: z.string() }),
  z.object({ kind: z.literal('deny'), reason: z.string() }),
]);
export type PermissionVerdict = z.infer<typeof permissionVerdictSchema>;
