# @headways/decisions-client

Operator-configured semantic relevance adapter for source evaluation. The caller
supplies `endpoint`, `model` and `apiKey` from trusted deployment configuration.

There is no built-in endpoint, model or API key and no environment fallback. The
adapter validates the endpoint before any request, does not follow redirects, and
reports missing or invalid configuration as the typed `provider_unavailable`
result. A semantic provider that is unavailable does not mean "no match"; callers
must keep their structured evaluation and cursor decisions separate. Worker cursor
and failure-path wiring is not part of this package.

## Behavior

- `classifySourceRelevance` makes one logical provider attempt and returns
  `ok`, `refused`, `retryable` or `fatal`.
- Inputs above the shared 512 KiB semantic limit fail as `input_too_large` without
  being truncated or sent.
- `429`/`5xx` return bounded retry eligibility; callers own the retry attempt
  loop and use `backoffSeconds` / `DECISIONS_MAX_ATTEMPTS`.
- Aborts map to a retryable `provider_timeout`; the default per-attempt timeout is
  `DECISIONS_TIMEOUT_MS`.
