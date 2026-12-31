// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
const docsPath = resolve(repoRoot, 'docs/container-images.md');

const DOCKERFILES = [
  {
    app: 'api',
    relPath: 'apps/api/Dockerfile',
    usesPrisma: true,
    expectedSnippet: /apps\/api\/dist\/index\.js/,
  },
  {
    app: 'web',
    relPath: 'apps/web/Dockerfile',
    usesPrisma: true,
    expectedSnippet: /apps\/web\/server\/index\.js/,
  },
  {
    app: 'worker',
    relPath: 'apps/worker/Dockerfile',
    usesPrisma: true,
    expectedSnippet: /import-only library/,
  },
  {
    app: 'egress-gateway',
    relPath: 'apps/egress-gateway/Dockerfile',
    usesPrisma: false,
    expectedSnippet: /tsx/,
  },
  {
    app: 'ingest',
    relPath: 'apps/ingest/Dockerfile',
    usesPrisma: false,
    expectedSnippet: /tsx/,
  },
];

const FORBIDDEN_PATTERNS = [
  {
    label: 'private/cloud registry or prod host',
    pattern: /gcr\.io|ghcr\.io|docker\.io|pkg\.dev|amazonaws\.com|headways\.ai|run\.app/i,
  },
  {
    label: 'private @headways-* package scope',
    pattern: /@headways-[a-z0-9-]+\//i,
  },
  {
    label: 'inline secret assignment',
    pattern: /(?:API_KEY|SECRET_KEY|PASSWORD|PRIVATE_KEY|DATABASE_URL)\s*[:=]\s*\S+/i,
  },
];

for (const spec of DOCKERFILES) {
  const fullPath = resolve(repoRoot, spec.relPath);

  test(`${spec.relPath}: exists with Apache-2.0 SPDX header`, () => {
    assert.equal(existsSync(fullPath), true, `missing Dockerfile: ${fullPath}`);
    const content = readFileSync(fullPath, 'utf8');
    const firstLine = content.split(/\r?\n/, 1)[0];
    assert.equal(firstLine, '# SPDX-License-Identifier: Apache-2.0');
  });

  test(`${spec.relPath}: uses multi-stage node:22-alpine, pinned pnpm, and non-root USER node`, () => {
    const content = readFileSync(fullPath, 'utf8');
    const fromMatches = content.match(/^FROM\s+node:22-alpine(?:\s+AS\s+\S+)?$/gm) ?? [];
    assert.ok(
      fromMatches.length >= 2,
      `expected at least 2 FROM node:22-alpine stages, found ${fromMatches.length}`,
    );
    assert.match(content, /pnpm@10\.30\.2/);
    assert.match(content, /^USER\s+node$/m);
    assert.match(content, /--chown=node:node/);
    assert.match(content, spec.expectedSnippet);
  });

  test(`${spec.relPath}: target-only Prisma binary target matches app usage`, () => {
    const content = readFileSync(fullPath, 'utf8');
    if (spec.usesPrisma) {
      assert.match(content, /PRISMA_CLI_BINARY_TARGETS=linux-musl-openssl-3\.0\.x/);
      assert.doesNotMatch(content, /darwin-|debian-openssl|windows/);
    } else {
      assert.doesNotMatch(content, /PRISMA_CLI_BINARY_TARGETS/);
    }
  });

  test(`${spec.relPath}: contains no private registries, GCP/prod hosts, enterprise scopes, or inline secrets`, () => {
    const content = readFileSync(fullPath, 'utf8');
    for (const rule of FORBIDDEN_PATTERNS) {
      assert.doesNotMatch(content, rule.pattern, `found forbidden ${rule.label}`);
    }
  });
}

test('docs/container-images.md: exists, references all 5 Dockerfiles, and states key constraints', () => {
  assert.equal(existsSync(docsPath), true, `missing doc: ${docsPath}`);
  const content = readFileSync(docsPath, 'utf8');

  for (const spec of DOCKERFILES) {
    assert.ok(
      content.includes(spec.relPath),
      `docs/container-images.md must reference ${spec.relPath}`,
    );
  }

  assert.match(content, /linux-musl-openssl-3\.0\.x/);
  assert.match(content, /USER node/);
  assert.match(content, /sha256:/);
  assert.match(content, /no container image has been built, signed, or pushed/i);

  for (const rule of FORBIDDEN_PATTERNS) {
    assert.doesNotMatch(content, rule.pattern, `found forbidden ${rule.label} in container-images.md`);
  }
});
