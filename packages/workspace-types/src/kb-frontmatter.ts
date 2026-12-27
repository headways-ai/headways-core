import yaml from 'js-yaml';

export interface FrontmatterSplit {
  frontmatter: Record<string, unknown> | null;
  body: string;
}

/**
 * Split a leading `---`-delimited YAML frontmatter block (the wiki page
 * convention — see wiki/scripts/validate-frontmatter.mjs) off markdown
 * content, so it can be shown as metadata instead of rendered inline.
 *
 * Only a valid mapping is removed. Broken YAML, a non-mapping document, or an
 * unclosed delimiter leaves the content untouched — link-looking text in
 * invalid frontmatter remains body text.
 */
export function splitFrontmatter(content: string): FrontmatterSplit {
  const lines = content.split('\n');
  if (lines[0]?.trim() !== '---') return { frontmatter: null, body: content };

  const closeOffset = lines.slice(1).findIndex((line) => line.trim() === '---');
  if (closeOffset === -1) return { frontmatter: null, body: content };

  const raw = lines.slice(1, closeOffset + 1).join('\n');
  const body = lines
    .slice(closeOffset + 2)
    .join('\n')
    .replace(/^\n+/, '');

  try {
    const parsed = yaml.load(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { frontmatter: null, body: content };
    }
    return { frontmatter: parsed as Record<string, unknown>, body };
  } catch {
    return { frontmatter: null, body: content };
  }
}
