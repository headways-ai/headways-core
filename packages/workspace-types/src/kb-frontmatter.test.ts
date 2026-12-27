import { describe, expect, it } from 'vitest';
import { splitFrontmatter } from './kb-frontmatter.js';

describe('splitFrontmatter', () => {
  it('splits a valid object block', () => {
    const { frontmatter, body } = splitFrontmatter('---\ntitle: Doc\ntags: [a, b]\n---\n\n# Body\n');
    expect(frontmatter).toEqual({ title: 'Doc', tags: ['a', 'b'] });
    expect(body).toBe('# Body\n');
  });

  it('keeps invalid YAML intact so link-looking text stays body text', () => {
    const content = '---\ntitle: [unterminated\n---\n[link](./x.md)\n';
    expect(splitFrontmatter(content)).toEqual({ frontmatter: null, body: content });
  });

  it('keeps a non-mapping block intact', () => {
    const content = '---\n- list\n---\nbody';
    expect(splitFrontmatter(content)).toEqual({ frontmatter: null, body: content });
  });

  it('keeps an unclosed delimiter intact', () => {
    const content = '---\ntitle: x\nbody';
    expect(splitFrontmatter(content)).toEqual({ frontmatter: null, body: content });
  });
});
