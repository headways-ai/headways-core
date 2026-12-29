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
- advertises only tools the caller explicitly passes (no tools field when none)
  and only runs its injected executor after `message_stop`, a stop reason and
  complete content-block validation; it relays an allowed text result or denial.
  It never runs a local tool itself; an allow decision without an explicit text
  result fails the exchange;
- reports the run-budget denial body's `HEADWAYS_RUN_BUDGET_EXCEEDED` marker on
  HTTP 403 as `BROKER_BUDGET_EXCEEDED` instead of an ordinary HTTP error.

`src/open-runner-tool-turn.ts` implements one bounded tool turn over that client:

- extracts the pinned `list_routines` handler body as the dependency-free
  `createListRoutinesHandler`, with `listRoutinesToolDefinition` and
  `buildRoutineLookupCatalog` keeping the tool definition/registration separate;
- offers the lookup only under the existing authoring rule
  (`user_initiated` or a subject) or the diagnostic rule (server-classified
  `routineDebugEligible` plus replay/source/skill exclusions). Diagnostic
  `purpose` and hints additionally require the explicitly wired debug capability
  (`debugReadToolsWired`), matching the pinned server's supplied-debug-tools
  requirement; a model-supplied `purpose` argument is ignored;
- provides `createRunRoutineLookupClient`, the authenticated
  `GET /v1/workspace/runs/:id/routines` contract (`query`, `purpose`, run bearer
  token) used by the handler; tests exercise it against a synthetic loopback
  endpoint;
- routes every advertised tool call through the ported `makeCanUseTool` gate and
  the run-token permission-check client, with `ask` failing closed when no
  approval channel is armed, and denies a missing handler;
- threads the caller `AbortSignal` through the permission check and lookup HTTP
  requests, so an abort closes the loopback connection and no follow-up request
  or handler result is used;
- turns allowed results and denials into `tool_result` blocks, continues the
  broker turn, sums usage across exchanges, and stops on caller cancellation or
  the broker's budget rejection. On an exchange that exhausts `maxTurns`, no
  permission check or handler runs before `RUNNER_TURN_LIMIT` is thrown;
- requires HTTPS for non-loopback broker, permission and lookup endpoints.
  Loopback HTTP exists only for synthetic tests.

It is **not** an agent loop, tool host, sandbox launcher, MCP host, persistent
session or warm-spare implementation, and it does not imitate an SDK. The tests'
loopback lookup endpoint implements the HTTP response shape with fixture rows;
the real API receiver and database authorization (`resolveRoutineDebugCaller`,
`runWorkspaceScope`, workspace visibility) are not exercised. Permission-check
allow/deny responses are synthetic loopback responses: pinned `toolWriteDecision`
allows non-write tools, so a local permission-response denial is not native
`list_routines` server authorization. Deployed TLS and budget finalization are
not claimed.

## Tests

Run from the repository root:

```bash
pnpm exec vitest run \
  apps/agent-runner/src/open-broker-protocol.test.ts \
  apps/agent-runner/src/open-runner-tool-turn.test.ts
```

The tests use real local loopback HTTP/SSE broker, permission and run-lookup
servers with synthetic credentials and payloads. They cover the request path,
credential confinement, streaming/usage, no-follow redirects, abort (including
closing the loopback connection), budget rejection, non-2xx no-fallback, exact
tool advertisement/refusal, deferred execution until validated framing,
authoring and wired-debug eligibility, allowed/denied/ask permission outcomes,
missing handlers, extracted `list_routines` output as the tool result, `maxTurns`
bounds, and truncated-stream rejection.

## Tool boundary (not built here)

The existing runner tool implementations are SDK-coupled: the proprietary
`@anthropic-ai/claude-agent-sdk` supplies the agent loop and built-in tools, and
`dispatcher.ts` dynamically imports its `tool`/`createSdkMcpServer` helpers for
the connector, routine, skill and web-search in-process servers. This slice
builds, replaces or advertises none of those tools; it extracts only
`list_routines`. The reusable boundaries and the capabilities still needed for
a real tool host are inventoried in the worklog.
