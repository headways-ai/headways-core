import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  assertRealDirectoryInside,
  findSharpPaths,
  isSharpEntry,
  removeSharpEntries,
} from './package-standalone.mjs';

test('anchored Sharp matching accepts exact packages and rejects substrings/scopes', () => {
  for (const [name, parentName] of [
    ['sharp', 'node_modules'],
    ['sharp@0.35.6_x', '.pnpm'],
    ['sharp@0.35.6_@types+node@25.9.2', '.pnpm'],
    ['sharp-linuxmusl-arm64', '@img'],
    ['@img+sharp-linuxmusl-arm64@0.35.6', '.pnpm'],
    ['@img+sharp-libvips-linuxmusl-arm64@1.3.5', '.pnpm'],
    ['@img+colour@1.1.0', '.pnpm'],
    ['colour', '@img'],
    ['libvips-cpp.so.8.18.8', ''],
  ])
    assert.equal(isSharpEntry(name, parentName), true, name);

  for (const [name, parentName] of [
    ['@img', 'node_modules'],
    ['mysharp', ''],
    ['sharpfree', ''],
    ['sharp-libvips-notes', ''],
    ['not-libvips', ''],
    ['colour', 'node_modules'],
    ['unrelated', '@img'],
  ])
    assert.equal(isSharpEntry(name, parentName), false, name);
});

test('pruning removes pinned Sharp package paths without following nested symlinks', async () => {
  const temp = await mkdtemp(path.join(tmpdir(), 'm24-docs-pack-prune-'));
  try {
    const nodeModules = path.join(temp, 'node_modules');
    const pnpm = path.join(nodeModules, '.pnpm');
    await mkdir(path.join(pnpm, 'sharp@0.35.6_x', 'node_modules', 'sharp'), { recursive: true });
    await mkdir(path.join(pnpm, '@img+sharp-linuxmusl-arm64@0.35.6'), { recursive: true });
    await mkdir(path.join(pnpm, '@img+sharp-libvips-linuxmusl-arm64@1.3.5'), { recursive: true });
    await mkdir(path.join(pnpm, '@img+colour@1.1.0'), { recursive: true });
    await mkdir(path.join(pnpm, '@img', 'unrelated'), { recursive: true });
    await mkdir(path.join(pnpm, 'unrelated'), { recursive: true });

    const outside = path.join(temp, 'outside');
    await mkdir(outside);
    await writeFile(path.join(outside, 'sharp'), 'must survive outside the generated tree');
    await symlink(outside, path.join(nodeModules, 'linked-package'), 'dir');

    assert.ok((await findSharpPaths(nodeModules)).length > 0);
    await removeSharpEntries(nodeModules);

    for (const gone of [
      path.join(pnpm, 'sharp@0.35.6_x'),
      path.join(pnpm, '@img+sharp-linuxmusl-arm64@0.35.6'),
      path.join(pnpm, '@img+sharp-libvips-linuxmusl-arm64@1.3.5'),
      path.join(pnpm, '@img+colour@1.1.0'),
    ])
      assert.equal(existsSync(gone), false, gone);
    assert.equal(existsSync(path.join(pnpm, '@img', 'unrelated')), true);
    assert.equal(existsSync(path.join(pnpm, 'unrelated')), true);
    assert.equal(existsSync(path.join(outside, 'sharp')), true);
    assert.deepEqual(await findSharpPaths(nodeModules), []);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});

test('symlinked root and top-level node_modules are rejected; outside directories are rejected', async () => {
  const temp = await mkdtemp(path.join(tmpdir(), 'm24-docs-pack-guard-'));
  try {
    const real = path.join(temp, 'real');
    const outside = path.join(temp, 'outside');
    const tree = path.join(temp, 'tree');
    await mkdir(real);
    await mkdir(outside);
    await mkdir(tree);
    await symlink(real, path.join(temp, 'linked-root'), 'dir');
    await symlink(outside, path.join(tree, 'node_modules'), 'dir');

    await assert.doesNotReject(assertRealDirectoryInside(real, temp, 'real'));
    await assert.rejects(
      assertRealDirectoryInside(path.join(temp, 'linked-root'), temp, 'standalone root'),
      /symlinked|non-directory/,
    );
    await assert.rejects(
      assertRealDirectoryInside(path.join(tree, 'node_modules'), tree, 'node_modules'),
      /symlinked|non-directory/,
    );
    await assert.rejects(
      assertRealDirectoryInside(outside, tree, 'outside'),
      /outside the intended generated tree/,
    );
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});
