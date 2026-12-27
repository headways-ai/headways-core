# @headways/url-guard

SSRF guard for outbound HTTP destinations: `isPrivateAddress` (IPv4/IPv6 + CGNAT 100.64/10 and benchmarking 198.18/15 ranges) and `assertSafeUrl` (HTTPS-only, no URL credentials, DNS-resolve-all-addresses-must-be-public).

`allowInsecureLocalhost` opts a consumer into plain-HTTP localhost targets (used by the OTel emitter for local collectors). Webhook save/send paths use the strict default.

## Usage

```ts
import { assertSafeUrl } from '@headways/url-guard';

await assertSafeUrl('https://example.com/hook'); // throws UnsafeUrlError on violation
```