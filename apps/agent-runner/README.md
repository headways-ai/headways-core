# Agent runner (bounded broker-protocol slice)

This directory is currently a **source-only isolated slice**, not the full agent
runner application. It has no package manifest, is not in the pnpm workspace,
and is not wired into `main.ts`/`dispatcher.ts` or any default path. The full
runner still requires the open `AgentBackend` implementation and tool/persistence
parity described in the worklog; those acceptance items are not dropped.

## What is here

`src/open-broker-protocol.ts` implements one bounded, real exchange against the
existing run-scoped model broker:

- `POST ${credential.baseUrl}/v1/messages` with an Anthropic Messages-compatible
  JSON body and `stream: true`;
- the run-issued model credential is the sole source of destination, bearer auth,
  and model selection — no environment fallback, retry, redirect or alternate
  endpoint;
- parses the broker's SSE stream into text/tool_use content blocks, streaming
  text deltas and accumulated usage;
- honours caller `AbortSignal` without retrying;
- advertises only tools the caller explicitly passes (no tools field when none),
  and refuses every `tool_use` without executing a local tool. An optional
  deny-only `executeTool` injection exists solely to exercise negotiation and
  refusal; a non-deny decision fails the exchange.

It is **not** an agent loop, tool host, sandbox launcher, MCP host, persistent
session or warm-spare implementation, and it does not imitate an SDK.

## Tests

Run from the repository root:

```bash
pnpm exec vitest run apps/agent-runner/src/open-broker-protocol.test.ts
```

The tests use a real local loopback HTTP/SSE server with synthetic credentials
and protocol payloads. They cover the request path, credential confinement,
streaming/usage, no-follow redirects, abort, non-2xx no-fallback, exact tool
advertisement/refusal and truncated-stream rejection.

## Tool boundary (not built here)

The existing runner tool implementations are SDK-coupled: the proprietary
`@anthropic-ai/claude-agent-sdk` supplies the agent loop and built-in tools, and
`dispatcher.ts` dynamically imports its `tool`/`createSdkMcpServer` helpers for
the connector, routine, skill and web-search in-process servers. This slice
does not build, replace or advertise those tools. The reusable boundaries and
the capabilities still needed for a real tool host are inventoried in the
worklog.
