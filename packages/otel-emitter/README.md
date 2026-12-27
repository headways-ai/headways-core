# `@headways/otel-emitter`

Shared library for Headways' customer-facing OTLP emission. It owns the event registry, content-inclusion boundary, audit mappings, delivery failure classification, and OTLP request construction.

```ts
import { postOtlp, logEnvelope, resourceAttributes } from '@headways/otel-emitter';

await postOtlp(
  endpoint,
  'logs',
  logEnvelope(resourceAttributes({ organizationId }), records),
  authHeaderName,
  authHeaderValue,
);
```

Authentication values and message content are never included in errors or structured logs.
