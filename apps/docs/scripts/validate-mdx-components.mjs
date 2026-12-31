/**
 * Build gate: every JSX component used in content/ must be mapped in
 * components/mdx.tsx.
 *
 * Why this exists: the content routes bail out of static prerendering at
 * build time, so an unmapped component does not fail `next build`; it
 * throws (_missingMdxReference) only when the page is first requested.
 * This script makes the failure loud at build instead of at runtime.
 *
 * It extracts the keys of the object returned by getMDXComponents() and
 * scans all .mdx files for capitalized JSX tags, ignoring fenced code
 * blocks, inline code, and template-literal snippets (e.g. the code={`...`}
 * props used by ComponentPreview).
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const contentDir = join(root, 'content');
const mapFile = join(root, 'components', 'mdx.tsx');

function extractMapKeys(source) {
  const start = source.indexOf('export function getMDXComponents');
  if (start === -1) {
    throw new Error('getMDXComponents not found in components/mdx.tsx');
  }
  const returnIdx = source.indexOf('return {', start);
  const end = source.indexOf('};', returnIdx);
  const body = source.slice(returnIdx + 'return {'.length, end);
  const keys = new Set();
  for (const line of body.split('\n')) {
    const m = line.match(/^\s*(?:'([^']+)'|([A-Za-z_$][\w$]*))\s*[:,]/);
    if (m) keys.add(m[1] ?? m[2]);
  }
  if (keys.size === 0) {
    throw new Error('Could not extract any keys from getMDXComponents()');
  }
  return keys;
}

function* mdxFiles(dir) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) yield* mdxFiles(full);
    else if (entry.endsWith('.mdx')) yield full;
  }
}

/** Remove fenced code blocks, then any remaining backtick-delimited spans
 *  (inline code and template literals inside JSX attributes). */
function stripCode(text) {
  return text.replace(/```[\s\S]*?```/g, '').replace(/`[^`]*`/g, '');
}

const mapKeys = extractMapKeys(readFileSync(mapFile, 'utf8'));
const failures = [];

for (const file of mdxFiles(contentDir)) {
  const prose = stripCode(readFileSync(file, 'utf8'));
  for (const m of prose.matchAll(/<([A-Z][A-Za-z0-9]*)/g)) {
    const tag = m[1];
    if (!mapKeys.has(tag)) {
      failures.push(`${relative(root, file)}: <${tag}> is not mapped in components/mdx.tsx`);
    }
  }
}

if (failures.length > 0) {
  console.error('Unmapped MDX components (would 500 at request time):\n');
  for (const f of [...new Set(failures)]) console.error(`  ${f}`);
  console.error('\nMap them in apps/docs/components/mdx.tsx or remove the usage.');
  process.exit(1);
}

console.log(
  `MDX component map OK (${mapKeys.size} mapped components, all content usages covered).`,
);
