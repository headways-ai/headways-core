/**
 * Client for the in-pod handle resolver (opaque connection handles).
 *
 * Real implementation arrives in Phase 6 (T211/T213). For now we keep an
 * in-memory ledger so `lifecycle.teardown()` can iterate + revoke whatever
 * was minted. Anyone calling `mintHandle()` is responsible for calling
 * `releaseHandle()` (or letting teardown sweep) — the agent-runner outbound
 * tool path will wire that in T212.
 */

export type Handle = string & { readonly __brand: 'SandboxHandle' };

const live = new Set<Handle>();

export function trackHandle(handle: string): Handle {
  const h = handle as Handle;
  live.add(h);
  return h;
}

export function releaseHandle(handle: Handle): void {
  live.delete(handle);
}

export async function revokeAllHandles(): Promise<void> {
  // Phase 6 (T213) replaces this with a real DELETE
  // /v1/workspace/runs/:id/connection-handles/:handle call.
  live.clear();
}

export async function fetchViaHandle(_handle: Handle, _request: Request): Promise<Response> {
  throw new Error('fetchViaHandle not implemented — wired in Phase 6 (T211)');
}
