# @headways/ingest (bounded normalizer slice)

Core slice of the pinned ingest app: the pure customer-operated normalizer
modules for Claude Code/Cowork OTEL log records and ChatGPT Enterprise compliance
records. It imports the seeded `@headways/otel-schema` types and event-id helper.

The HTTP route, authorization middleware, database access, DBOS workflow, GCS
writers and server listener are **not** included. They require Prisma/DBOS/GCS
closure and existing authorization that this slice does not fake or reimplement.
The connector packages are seeded separately; their tests live in this app only
to exercise their existing fetch-stubbed mapping behaviour.
