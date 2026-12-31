import { IDENTITY_ADAPTER_API_VERSION, type IdentityAdapterBindingV1 } from './identity-adapter.js';

export type IdentityAdapterDirectoryDomainsV1 =
  | { mode: 'none' }
  | { mode: 'list'; domains: readonly string[] };

export type IdentityAdapterSenderIdentityV1 = {
  subject: string;
  email?: string;
};

export type IdentityAdapterTrustedBindingV1 = {
  sender: IdentityAdapterSenderIdentityV1;
  binding: IdentityAdapterBindingV1;
  directoryDomains: IdentityAdapterDirectoryDomainsV1;
};

export function identityAdapterBindingScopeKey(
  binding: Pick<IdentityAdapterBindingV1, 'adapterId' | 'organizationId'>,
): string {
  return `${binding.adapterId}\u0000${binding.organizationId}`;
}

function nonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function validateSender(scope: string, sender: unknown): IdentityAdapterSenderIdentityV1 {
  if (typeof sender !== 'object' || sender === null || Array.isArray(sender)) {
    throw new Error(`identity adapter trusted binding ${scope} has no verified sender`);
  }
  const candidate = sender as Record<string, unknown>;
  if (Object.keys(candidate).some((key) => key !== 'subject' && key !== 'email')) {
    throw new Error(`identity adapter trusted binding ${scope} has an unknown sender field`);
  }
  if (!nonEmptyString(candidate.subject)) {
    throw new Error(`identity adapter trusted binding ${scope} has no verified sender subject`);
  }
  if (candidate.email !== undefined && !nonEmptyString(candidate.email)) {
    throw new Error(`identity adapter trusted binding ${scope} has an invalid sender email`);
  }
  return {
    subject: candidate.subject as string,
    ...(candidate.email === undefined
      ? {}
      : { email: (candidate.email as string).trim().toLowerCase() }),
  };
}

function validateDirectoryDomains(
  scope: string,
  policy: unknown,
): IdentityAdapterDirectoryDomainsV1 {
  if (typeof policy !== 'object' || policy === null || Array.isArray(policy)) {
    throw new Error(`identity adapter trusted binding ${scope} has no directory domain policy`);
  }
  const candidate = policy as Record<string, unknown>;
  if (candidate.mode === 'none') {
    if (Object.keys(candidate).some((key) => key !== 'mode')) {
      throw new Error(`identity adapter trusted binding ${scope} has an invalid domain policy`);
    }
    return { mode: 'none' };
  }
  if (candidate.mode !== 'list' || !Array.isArray(candidate.domains)) {
    throw new Error(`identity adapter trusted binding ${scope} has an invalid domain policy`);
  }
  if (Object.keys(candidate).some((key) => key !== 'mode' && key !== 'domains')) {
    throw new Error(`identity adapter trusted binding ${scope} has an invalid domain policy`);
  }
  if (candidate.domains.length === 0) {
    throw new Error(`identity adapter trusted binding ${scope} has an empty domain list`);
  }
  const domains: string[] = [];
  for (const domain of candidate.domains) {
    if (typeof domain !== 'string' || domain.trim().length === 0) {
      throw new Error(`identity adapter trusted binding ${scope} has an invalid domain entry`);
    }
    domains.push(domain.trim().toLowerCase());
  }
  return { mode: 'list', domains };
}

export function validateIdentityAdapterTrustedBindings(
  bindings: readonly IdentityAdapterTrustedBindingV1[],
): readonly IdentityAdapterTrustedBindingV1[] {
  if (!Array.isArray(bindings) || bindings.length === 0) {
    throw new Error('identity adapter trusted bindings are required');
  }
  const scopes = new Set<string>();
  const organizations = new Set<string>();
  const validated = bindings.map((entry) => {
    if (typeof entry !== 'object' || entry === null) {
      throw new Error('identity adapter trusted binding is invalid');
    }
    const binding = entry.binding;
    if (
      typeof binding !== 'object' ||
      binding === null ||
      binding.apiVersion !== IDENTITY_ADAPTER_API_VERSION ||
      !nonEmptyString(binding.adapterId) ||
      !nonEmptyString(binding.organizationId) ||
      !nonEmptyString(binding.issuer) ||
      !nonEmptyString(binding.audience) ||
      !nonEmptyString(binding.compatibleCore) ||
      (binding.status !== 'active' && binding.status !== 'disabled')
    ) {
      throw new Error(
        'identity adapter trusted binding does not match the pinned binding contract',
      );
    }
    const scope = identityAdapterBindingScopeKey(binding);
    if (scopes.has(scope)) {
      throw new Error(`identity adapter trusted binding ${scope} is ambiguous`);
    }
    scopes.add(scope);
    if (organizations.has(binding.organizationId)) {
      throw new Error(
        `identity adapter trusted bindings for organization ${binding.organizationId} are ambiguous`,
      );
    }
    organizations.add(binding.organizationId);
    return {
      sender: validateSender(scope, entry.sender),
      binding,
      directoryDomains: validateDirectoryDomains(scope, entry.directoryDomains),
    };
  });
  return validated;
}
