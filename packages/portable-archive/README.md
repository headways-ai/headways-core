# Portable organization archive

The portable archive is a deterministic `tar.gz` that carries one organization's
portable data between compatible Headways installations. It is the public
portability contract, not a backup replacement and not a mechanism for copying
control-plane state or live credentials.

The normative format is the
[Portable Organization Archive v1 contract](../../specs/008-open-source-platform/contracts/portable-archive.md)
and the [manifest schema](../../contracts/archive/v1/manifest.schema.json).

## Operations

The public package and its CLI operate on one explicit organization at a time.

- **Export** — resolve one organization, take a consistent source snapshot,
  enumerate the registered ownership categories, copy blobs by digest, generate
  secret references and commercial-state descriptors, write checksums, and sign
  the manifest.
- **Verify** — validate archive path safety, manifest and signature, checksums,
  format and compatibility, ownership, category counts, and blob hashes. No live
  rows, credentials, or assignments are written.
- **Import** — validate into staging, produce a dry-run report, then apply under
  the target import lock. The operation is resumable and commits only after the
  full staged validation succeeds.
- **Inspect** — read an archive's manifest, category counts, compatibility,
  unresolved secret references, and commercial-state descriptors without
  importing it.

The CLI exposes the same operations through
`headways admin archive <export|verify|import|inspect>`. Every command requires
one organization or archive identity. A dry-run is the default for import;
`--apply` is explicit.

## Compatibility rules

- The archive `formatVersion` and source core/schema versions must be checked
  before any target write.
- A target accepts an archive only when the core compatibility declaration lists
  the source release as supported and the target's schema and contract versions
  are compatible.
- Downgrades are allowed only when the published compatibility declaration says
  that the archive preserves the required newer state. Otherwise the import is
  rejected before staging.
- A newer unknown archive format, unknown core feature, ambiguous ownership, or
  missing required secret reference fails closed. The target's previous
  consistent state is preserved.
- Record sets and blob digests are immutable; an archive never points at a live
  source database or source object-storage prefix.

## Exclusions

A portable archive does not contain raw passwords, API tokens, OAuth secrets,
private keys, decrypted credentials, hosted billing or credit state, Stripe
references, control-plane credentials, fleet placement/capacity, operator
identity, runner assignments, execution generations, device grants, or live
share-link tokens. Hosted payer state is not imported; the target cannot silently
debit another pool or fall back to a human payer.

Share links and triggers may retain their intent and history, but restoring them
does not recreate a usable credential or re-arm execution. The operator must
re-supply credentials, rebind messaging, and explicitly re-arm schedules and
watchers after duplicate-prevention checks.

## Operator round trip

1. **Preflight.** Confirm the source organization, compatibility, capacity,
   ownership coverage, backup requirement, and that no incompatible work is
   using the old writer.
2. **Freeze or drain.** Record the migration cut point. Active and queued work
   must be drained or stopped with a terminal disposition before replacement
   authority starts. Parked work can be retained as read-only history.
3. **Export.** Run export to a private operator path. Verify the archive
   signature/checksums and inspect counts, unresolved secret references, and
   commercial-state descriptors.
4. **Transfer.** Move the archive through the operator's own secure channel.
   Treat it as sensitive customer data even though secret values are excluded.
5. **Dry run.** Validate on the target and review inserts, conflicts, category
   outcomes, credentials to re-supply, and unavailable commercial behavior.
6. **Apply.** Acquire the target import lock and apply under the dry-run's
   archive identity. Resume the same operation after interruption; never start a
   second concurrent import.
7. **Verify.** Compare stable IDs, category counts, authorization relationships,
   policy versions, and blob hashes. Rebuild derived inbox and knowledge-graph
   views under the target's current authority.
8. **Re-enable explicitly.** Re-supply credentials, rebind messaging, and re-arm
   triggers or watchers. Confirm consumed occurrences and ingress/effect receipts
   prevent replay of historical actions.
9. **Retire the source.** Revoke obsolete credentials and links, retain audit and
   retention evidence, and remove the source only when its operator policy
   permits.

For a managed-to-OSS restore, the archive must work without a hosted entitlement.
Any capability not available in the target is reported as unavailable; it must
not block unrelated core import or trigger a hidden hosted call.
