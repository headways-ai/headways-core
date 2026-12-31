# @headways/webhook-emitter

Bounded Core slice of the pinned webhook-emitter package: the run-status event
catalog, Standard-Webhooks v1 signing/verification, and guarded delivery.

The catalog maps run audit actions to event types and derives public origins.
`signDelivery` / `verifyDeliverySignature` are the pinned Standard-Webhooks v1
implementation. `deliverWebhook` signs the envelope, refuses redirects, and on a
real send validates the destination with `@headways/url-guard` before connecting.

Not included in this slice: the transactional outbox (`writeWebhookOutbox`,
`buildEventData`, retry/backoff constants). Those require the `@headways/db`
Prisma transaction client, which is not part of this Core candidate. Transaction
and outbox acceptance is not claimed; worker wiring remains a dependency.

## Usage

```ts
import { mapAuditToEvent, endpointMatches, deliverWebhook } from '@headways/webhook-emitter';

const event = mapAuditToEvent('run.completed', runContext);
// then, for the selected endpoint:
await deliverWebhook({ url, secret, eventId, body });
```
