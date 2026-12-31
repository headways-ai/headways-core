/**
 * The AES-256-GCM credential implementation now lives in `@headways/db` so the
 * API admin primitives and the worker delivery path share one format. The
 * worker bundle inlines this pure subpath (no Prisma client) so the compiled
 * artifact stays self-contained. This module keeps the existing worker export
 * surface unchanged.
 */
export {
  assertWebhookCredentialConfiguration,
  decryptWebhookEndpointSecret,
  encryptWebhookEndpointSecret,
  WebhookCredentialConfigurationError,
  WebhookCredentialDecryptError,
} from '@headways/db/webhook-credentials';
