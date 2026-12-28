#!/usr/bin/env node
/**
 * Build the docs standalone artifact for deployment:
 *   node scripts/package-standalone.mjs
 * Run after `pnpm --filter docs build` in the same checkout. Copies static
 * assets into the traced standalone tree, prunes only Sharp/Sharp-native/libvips
 * packages, verifies the final tree, then validates a disposable copy with the
 * standalone server so the smoke test does not mutate the delivered artifact.
 */
import { spawn } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { cp, lstat, mkdir, mkdtemp, readdir, realpath, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const docsRoot = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const nextRoot = path.join(docsRoot, '.next');
const standaloneRoot = path.join(nextRoot, 'standalone');

const SHARP_NATIVE_PACKAGE =
  /^sharp-(?:libvips-)?(?:darwin|freebsd|linux|linuxmusl|wasm32|webcontainers|win32)[a-z0-9-]*$/;
const LIBVIPS_FILE = /^libvips(?:[.-]|$)/;

/** Match whole Sharp/Sharp-native/libvips package names, not substrings/scopes. */
export function isSharpEntry(name, parentName = '') {
  const lower = name.toLowerCase();
  const pnpmName = lower.startsWith('@img+') ? lower.slice('@img+'.length) : null;
  const bare = (pnpmName ?? lower).split('@')[0];
  if (bare === 'sharp') return true;
  if (SHARP_NATIVE_PACKAGE.test(bare)) return true;
  if (bare === 'colour' && (pnpmName !== null || parentName.toLowerCase() === '@img')) return true;
  return LIBVIPS_FILE.test(lower);
}

/** Reject a symlinked or escaping directory before traversing/deleting its contents. */
export async function assertRealDirectoryInside(dir, root, label) {
  const info = await lstat(dir);
  if (!info.isDirectory()) throw new Error(`refusing symlinked or non-directory ${label}: ${dir}`);
  const [realRoot, realDir] = await Promise.all([realpath(root), realpath(dir)]);
  if (realDir !== realRoot && !realDir.startsWith(`${realRoot}${path.sep}`))
    throw new Error(`${label} resolves outside the intended generated tree: ${dir}`);
}

async function lstatOrNull(pathname) {
  try {
    return await lstat(pathname);
  } catch (error) {
    if (error && error.code === 'ENOENT') return null;
    throw error;
  }
}

export async function removeSharpEntries(dir, parentName = path.basename(dir)) {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch (error) {
    if (error && error.code === 'ENOENT') return;
    throw error;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (isSharpEntry(entry.name, parentName)) {
      await rm(full, { recursive: true, force: true });
    } else if (entry.isDirectory()) {
      // Dirent.isDirectory() is false for symlinks, so nested links are never followed.
      await removeSharpEntries(full, entry.name);
      if (entry.name === '@img' && (await readdir(full)).length === 0)
        await rm(full, { recursive: true, force: true });
    }
  }
}

export async function findSharpPaths(dir, found = [], parentName = path.basename(dir)) {
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (isSharpEntry(entry.name, parentName)) found.push(full);
    else if (entry.isDirectory()) await findSharpPaths(full, found, entry.name);
  }
  return found;
}

async function findNativeFiles(dir, found = []) {
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.name.endsWith('.node')) found.push(full);
    else if (entry.isDirectory()) await findNativeFiles(full, found);
  }
  return found;
}

async function countEntries(dir) {
  let total = 0;
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isDirectory()) total += await countEntries(path.join(dir, entry.name));
    else total += 1;
  }
  return total;
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

async function validateServer(serverRoot) {
  const port = await freePort();
  const child = spawn(process.execPath, [path.join(serverRoot, 'server.js')], {
    cwd: serverRoot,
    env: {
      ...process.env,
      NODE_ENV: 'production',
      PORT: String(port),
      HOSTNAME: '127.0.0.1',
      NEXT_TELEMETRY_DISABLED: '1',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout?.on('data', (chunk) => {
    output += String(chunk);
  });
  child.stderr?.on('data', (chunk) => {
    output += String(chunk);
  });
  const base = `http://127.0.0.1:${port}`;
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  try {
    let ready = false;
    for (let attempt = 0; attempt < 120; attempt += 1) {
      if (child.exitCode !== null) break;
      try {
        const response = await fetch(`${base}/health/live`);
        if (response.ok) {
          ready = true;
          await response.text();
          break;
        }
      } catch {
        // Server not listening yet.
      }
      await sleep(250);
    }
    if (!ready) throw new Error(`standalone server did not become ready\n${output}`);

    const get = async (pathname) => {
      const response = await fetch(`${base}${pathname}`, { redirect: 'manual' });
      return { status: response.status, text: await response.text() };
    };

    const health = await get('/health/live');
    if (health.status !== 200 || health.text !== 'ok')
      throw new Error('standalone /health/live was not ok');

    for (const route of [
      '/docs',
      '/design',
      '/docs/contributing/development',
      '/design/components/alert',
    ]) {
      const page = await get(route);
      if (page.status !== 200 || !page.text.includes('<!DOCTYPE html>'))
        throw new Error(`standalone page ${route} failed: status ${page.status}`);
      if (route === '/docs/contributing/development' && !page.text.includes('license:check'))
        throw new Error('docs licensing/development page content missing');
    }

    const docsPage = await get('/docs');
    const assetPaths = new Set();
    for (const match of docsPage.text.matchAll(/["'](\/_next\/static\/[^"'\\ ]+)["']/g))
      assetPaths.add(match[1].replaceAll('&amp;', '&'));
    for (const asset of assetPaths) {
      const response = await fetch(`${base}${asset}`);
      if (response.status !== 200)
        throw new Error(`standalone static asset ${asset} returned ${response.status}`);
      await response.arrayBuffer();
    }
    if (assetPaths.size === 0) throw new Error('docs page referenced no static assets');

    const cssText = await Promise.all(
      [...assetPaths].filter((asset) => asset.endsWith('.css')).map((asset) => get(asset)),
    );
    if (!cssText.some((css) => css.text.includes('Georgia')))
      throw new Error('docs font fallback CSS is missing');

    const searchResponse = await get('/api/search-index');
    if (searchResponse.status !== 200)
      throw new Error(`search index returned ${searchResponse.status}`);
    const records = JSON.parse(searchResponse.text);
    if (!Array.isArray(records) || records.length === 0)
      throw new Error('search index was empty or not an array');
    if (!records.some((record) => String(record?.url ?? '').startsWith('/docs')))
      throw new Error('search index has no docs records');

    const image = await fetch(`${base}/_next/image?url=%2Ffavicon.ico&w=64&q=75`);
    if (image.status !== 404)
      throw new Error(`image optimizer route returned ${image.status}, expected 404`);
    await image.arrayBuffer();

    console.log(
      `standalone validation: health ok; 4 pages 200; ${assetPaths.size} static assets 200; ` +
        `search ${records.length} records; image optimizer 404; Georgia fallback present`,
    );
  } finally {
    child.kill('SIGTERM');
    await Promise.race([
      new Promise((resolve) => child.once('exit', resolve)),
      sleep(2000).then(() => child.kill('SIGKILL')),
    ]);
  }
}

async function main() {
  await assertRealDirectoryInside(nextRoot, docsRoot, '.next');
  await assertRealDirectoryInside(standaloneRoot, nextRoot, '.next/standalone');

  let serverRoot;
  for (const candidate of [path.join(standaloneRoot, 'apps', 'docs'), standaloneRoot]) {
    try {
      await assertRealDirectoryInside(candidate, standaloneRoot, 'standalone server root');
      if ((await lstat(path.join(candidate, 'server.js'))).isFile()) {
        serverRoot = candidate;
        break;
      }
    } catch {
      // Try the next candidate; a symlinked candidate is never accepted.
    }
  }
  if (!serverRoot) throw new Error('.next/standalone has no real server.js; run next build first');

  await assertRealDirectoryInside(path.join(serverRoot, '.next'), serverRoot, 'server .next');
  await assertRealDirectoryInside(path.join(nextRoot, 'static'), nextRoot, '.next/static');

  for (const dir of [
    path.join(standaloneRoot, 'node_modules'),
    path.join(serverRoot, 'node_modules'),
  ]) {
    if (await lstatOrNull(dir))
      await assertRealDirectoryInside(dir, standaloneRoot, 'standalone node_modules');
  }

  const staticTarget = path.join(serverRoot, '.next', 'static');
  await rm(staticTarget, { recursive: true, force: true });
  await mkdir(path.dirname(staticTarget), { recursive: true });
  await cp(path.join(nextRoot, 'static'), staticTarget, { recursive: true });

  const publicSource = path.join(docsRoot, 'public');
  if (existsSync(publicSource)) {
    await rm(path.join(serverRoot, 'public'), { recursive: true, force: true });
    await cp(publicSource, path.join(serverRoot, 'public'), { recursive: true });
  }

  await removeSharpEntries(path.join(standaloneRoot, 'node_modules'));
  await removeSharpEntries(path.join(serverRoot, 'node_modules'));

  const leftovers = await findSharpPaths(standaloneRoot);
  if (leftovers.length > 0)
    throw new Error(`Sharp/libvips leftovers in standalone: ${leftovers.slice(0, 5).join(', ')}`);
  const natives = await findNativeFiles(standaloneRoot);
  if (natives.length > 0)
    throw new Error(`native .node files left in standalone: ${natives.slice(0, 5).join(', ')}`);

  const beforeCount = await countEntries(standaloneRoot);
  console.log(`standalone packaged: ${beforeCount} entries; Sharp/libvips removed; static copied`);

  const validationDir = await mkdtemp(path.join(tmpdir(), 'm24-docs-standalone-validate-'));
  try {
    const copiedRoot = path.join(validationDir, 'standalone');
    await cp(standaloneRoot, copiedRoot, { recursive: true, verbatimSymlinks: true });
    const copiedServerRoot = path.join(copiedRoot, path.relative(standaloneRoot, serverRoot));
    await validateServer(copiedServerRoot);
  } finally {
    await rm(validationDir, { recursive: true, force: true });
  }

  const afterCount = await countEntries(standaloneRoot);
  if (afterCount !== beforeCount)
    throw new Error(
      `standalone artifact mutated during validation: ${beforeCount} -> ${afterCount} entries`,
    );
}

const modulePath = fileURLToPath(import.meta.url);
const invoked = process.argv[1];
if (
  invoked &&
  existsSync(modulePath) &&
  existsSync(invoked) &&
  realpathSync(invoked) === realpathSync(modulePath)
) {
  await main();
}
