# `@headways/messaging`

Provider-neutral contracts and pure logic for messaging: verified inbound
messages, bindings, routing, delivery, notices, setup, and bounded telemetry
signals. The package has no transport SDK, no credential field, and no network,
database, or environment access. It depends only on `zod`.

```bash
pnpm --filter @headways/messaging test
pnpm --filter @headways/messaging type-check
pnpm --filter @headways/messaging lint
```

## Hosted-looking labels are inert

Two public brand/telemetry labels look like Headways-managed capabilities. They
are string labels only; neither selects an app, credential, endpoint,
entitlement, or default registration.

- `SLACK_INSTALL_SOURCES = ['headways', 'byo']` in
  `src/slack-installation-signals.ts` is a bounded telemetry-signal enum value.
  It is used only by `z.enum(...)` for that signal schema.
- `TEAMS_ASSISTANT_ROUTINE_NAME` and `TEAMS_ASSISTANT_SYSTEM_INSTRUCTION` in
  `src/contracts.ts` are brand prompt text. `packages/db` seeding code consumes
  those constants for the built-in Teams assistant; this package performs no
  selection with them.

`src/hosted-labels.test.ts` is the narrow guard. It asserts the enum value and
prompt text are unchanged, that `SLACK_INSTALL_SOURCES` is referenced only by
its own signal module, that the Teams constants are referenced only by
`contracts.ts`, and that the only non-relative source import is `zod` with no
`process.env`, `fetch`, or network/database module access. Any credential,
registration, endpoint, or entitlement behaviour would need a new import or
dependency and fails this guard.

## Ownership

The message contracts, bindings, routing, delivery, and telemetry code here is
CORE. Hosted app registration, credential defaults, and managed operations are
not implemented in this package. The two hosted-looking values documented above
are the only Headways-flavoured labels, and both are inert and public-brand safe.
