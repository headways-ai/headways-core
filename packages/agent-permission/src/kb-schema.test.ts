import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createSpiceDbClient, type SpiceDbClient } from './spicedb.js';

const here = dirname(fileURLToPath(import.meta.url));
// The zed schema lives in the db package (shared source of truth).
const schemaPath = resolve(here, '../../db/spicedb/schema.zed');
const schemaText = readFileSync(schemaPath, 'utf8');

const endpoint = process.env.SPICEDB_ENDPOINT?.trim();
const token = process.env.SPICEDB_TOKEN?.trim();
const configured = !!endpoint && !!token;
const d = configured ? describe : describe.skip;

d('zed schema round-trip (live SpiceDB)', () => {
  let client: SpiceDbClient;

  beforeAll(() => {
    client = createSpiceDbClient({
      endpoint: endpoint!,
      token: token!,
      insecure:
        process.env.SPICEDB_INSECURE === '1' ||
        process.env.SPICEDB_INSECURE?.toLowerCase() === 'true',
    });
  });

  it('applies schema.zed and reads back the KB definitions (explicit-grant arms present)', async () => {
    await client.writeSchema({ schema: schemaText });
    const { schemaText: back } = await client.readSchema();
    expect(back).toContain('definition knowledge_base');
    expect(back).toContain('definition organization');
    expect(back).toContain('relation commentor');
    expect(back).toContain('relation commenter');
    expect(back).toContain('permission comment');
    // KB creation stays Postgres-isOrgAdmin-gated (create_knowledge_base not
    // provisioned), but the org-member arm is present for default-role grants.
    expect(back).not.toContain('permission create_knowledge_base');
    expect(back).toMatch(/definition organization \{[^}]*relation member[^}]*connector_admin[^}]*\}/);
  });

  it('evaluates a KB-page cascade: editor at root grants edit on a nested page', async () => {
    const kbId = `kb-${process.env.VITEST_WORKER_ID ?? 'w'}-1`;
    const rootId = `${kbId}/root`;
    const pageId = `${kbId}/page`;
    const editor = `u-ed-${kbId}`;
    const orgId = `o-${kbId}`;

    await client.writeSchema({ schema: schemaText });

    // KB + root folder + nested page (parent chain) + editor grant at root.
    // v1: no organization#member tuple — access is explicit-collaborator-only.
    await client.writeRelationships({
      updates: [
        {
          operation: 'TOUCH',
          relationship: {
            resource: { objectType: 'knowledge_base', objectId: kbId },
            relation: 'org',
            subject: { object: { objectType: 'organization', objectId: orgId } },
          },
        },
        {
          operation: 'TOUCH',
          relationship: {
            resource: { objectType: 'knowledge_base', objectId: kbId },
            relation: 'root',
            subject: { object: { objectType: 'folder', objectId: rootId } },
          },
        },
        {
          operation: 'TOUCH',
          relationship: {
            resource: { objectType: 'folder', objectId: rootId },
            relation: 'editor',
            subject: { object: { objectType: 'user', objectId: editor } },
          },
        },
        {
          operation: 'TOUCH',
          relationship: {
            resource: { objectType: 'document', objectId: pageId },
            relation: 'parent',
            subject: { object: { objectType: 'folder', objectId: rootId } },
          },
        },
      ],
    });

    // Editor grant cascades from root folder to the nested page via parent->edit.
    const edit = await client.checkPermission({
      resource: { objectType: 'document', objectId: pageId },
      permission: 'edit',
      subject: { object: { objectType: 'user', objectId: editor } },
    });
    expect(edit.allowed).toBe(true);

    // An explicit viewer grant at the root views (cascades) but cannot edit.
    const viewer = `u-vi-${kbId}`;
    await client.writeRelationships({
      updates: [
        {
          operation: 'TOUCH',
          relationship: {
            resource: { objectType: 'folder', objectId: rootId },
            relation: 'viewer',
            subject: { object: { objectType: 'user', objectId: viewer } },
          },
        },
      ],
    });
    const view = await client.checkPermission({
      resource: { objectType: 'document', objectId: pageId },
      permission: 'view',
      subject: { object: { objectType: 'user', objectId: viewer } },
    });
    expect(view.allowed).toBe(true);
    const viewerEdit = await client.checkPermission({
      resource: { objectType: 'document', objectId: pageId },
      permission: 'edit',
      subject: { object: { objectType: 'user', objectId: viewer } },
    });
    expect(viewerEdit.allowed).toBe(false);

    // A user who is not an org member has no access path (the org-member
    // default role is composed app-level from Postgres, not a SpiceDB tuple).
    const outsider = `u-out-${kbId}`;
    const outsiderView = await client.checkPermission({
      resource: { objectType: 'document', objectId: pageId },
      permission: 'view',
      subject: { object: { objectType: 'user', objectId: outsider } },
    });
    expect(outsiderView.allowed).toBe(false);

    // A commentor at the root can comment (cascades) but cannot edit.
    const commentor = `u-co-${kbId}`;
    await client.writeRelationships({
      updates: [
        {
          operation: 'TOUCH',
          relationship: {
            resource: { objectType: 'folder', objectId: rootId },
            relation: 'commentor',
            subject: { object: { objectType: 'user', objectId: commentor } },
          },
        },
      ],
    });
    const comment = await client.checkPermission({
      resource: { objectType: 'document', objectId: pageId },
      permission: 'comment',
      subject: { object: { objectType: 'user', objectId: commentor } },
    });
    expect(comment.allowed).toBe(true);
    const commentorEdit = await client.checkPermission({
      resource: { objectType: 'document', objectId: pageId },
      permission: 'edit',
      subject: { object: { objectType: 'user', objectId: commentor } },
    });
    expect(commentorEdit.allowed).toBe(false);
  });

  afterAll(async () => {
    // SpiceDB holds no client-side connection state to close; the gRPC channel
    // tears down with the process. Nothing to await here, but keep the hook as
    // a seam for future teardown (e.g. bulk-delete test tuples).
  });
});