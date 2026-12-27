import { describe, expect, it } from 'vitest';
import {
  classifyPage,
  extractKbLinkSlugs,
  isEligibleKbMarkdown,
  isKbRelativeDestination,
  kbPagePath,
  parseKbHref,
  resolveKbLink,
  resolveKbRootedPath,
  resolveRelativeKbLink,
  type KbTree,
} from './kb-links.js';

const folder = (id: string, name: string, parentFolderId: string | null = null) => ({
  id,
  name,
  parentFolderId,
  canEdit: true,
  updatedAt: '2026-01-01T00:00:00Z',
});
const page = (id: string, name: string, folderId: string) => ({
  id,
  name,
  folderId,
  version: 1,
  lastAuthorKind: 'human' as const,
  canEdit: true,
  updatedAt: '2026-01-01T00:00:00Z',
});

const rootId = 'kb-root';

describe('shared KB link resolution', () => {
  const tree: KbTree = {
    folders: [
      folder('guides', 'guides', rootId),
      folder('ops', 'ops', 'guides'),
      folder('hidden', 'hidden', rootId),
    ],
    pages: [
      page('p-start', 'Start.md', rootId),
      page('p-review', 'Review.md', 'guides'),
      page('p-policy', 'Policy.md', 'guides'),
      page('p-onboarding', 'Onboarding.md', 'ops'),
      page('p-orphan', 'Orphan.md', 'hidden'),
    ],
  };

  it('parses kb: links with and without a path', () => {
    expect(parseKbHref('kb:team')).toEqual({ slug: 'team', path: '' });
    expect(parseKbHref('kb:TEAM/guides/Review.md?x#y')).toEqual({
      slug: 'team',
      path: 'guides/Review.md',
    });
  });

  it('resolves bare, relative, rooted, and .md-optional paths', () => {
    expect(resolveRelativeKbLink(tree, rootId, 'guides/Review.md')?.id).toBe('p-review');
    expect(resolveRelativeKbLink(tree, rootId, 'guides/Review')?.id).toBe('p-review');
    expect(resolveRelativeKbLink(tree, 'guides', './Policy.md')?.id).toBe('p-policy');
    expect(resolveRelativeKbLink(tree, 'ops', '../Review.md')?.id).toBe('p-review');
    expect(resolveKbRootedPath(tree, 'guides/ops/Onboarding.md')?.id).toBe('p-onboarding');
  });

  it('clamps .. at the virtual root and strips query/fragment', () => {
    expect(resolveRelativeKbLink(tree, 'guides', '../../../Start.md#top')?.id).toBe('p-start');
    expect(resolveRelativeKbLink(tree, 'guides', './Review.md?view=1')?.id).toBe('p-review');
  });

  it('is case-sensitive for names', () => {
    expect(resolveRelativeKbLink(tree, 'guides', 'review.md')).toBeNull();
  });

  it('never resolves a hidden ancestor or a root-absolute path', () => {
    const visibleOnly: KbTree = { ...tree, folders: tree.folders.filter((f) => f.id !== 'hidden') };
    expect(resolveRelativeKbLink(visibleOnly, rootId, 'hidden/Orphan.md')).toBeNull();
  });

  it('resolves same-KB kb: links through the slug map and rejects other KBs', () => {
    const treeBySlug = { team: { kbId: 'kb-1', tree } };
    expect(resolveKbLink(treeBySlug, 'kb:team/guides/Review.md', null)?.id).toBe('p-review');
    expect(resolveKbLink(treeBySlug, 'kb:other/guides/Review.md', null)).toBeNull();
    expect(
      resolveKbLink(treeBySlug, './Policy.md', {
        kbId: 'kb-1',
        slug: 'team',
        folderId: 'guides',
      })?.id,
    ).toBe('p-policy');
  });

  it('classifies relative destinations for extraction without accepting externals', () => {
    expect(isKbRelativeDestination('./Review.md')).toBe(true);
    expect(isKbRelativeDestination('guides/Review.md')).toBe(true);
    expect(isKbRelativeDestination('kb:team/Review.md')).toBe(true);
    expect(isKbRelativeDestination('https://example.com/x')).toBe(false);
    expect(isKbRelativeDestination('mailto:a@b.c')).toBe(false);
    expect(isKbRelativeDestination('/absolute.md')).toBe(false);
    expect(isKbRelativeDestination('#anchor')).toBe(false);
  });

  it('extracts kb slugs from inline and reference links', () => {
    expect(
      extractKbLinkSlugs('[a](kb:one/x.md) [b](<kb:two/y.md>)\n\n[ref]: kb:three/z.md'),
    ).toEqual(['one', 'two', 'three']);
  });

  it('classifies page formats and markdown eligibility', () => {
    expect(classifyPage('text/markdown', 'a.md')).toBe('markdown');
    expect(classifyPage('text/markdown', 'legacy.html')).toBe('html');
    expect(isEligibleKbMarkdown('text/markdown', 'a.md')).toBe(true);
    expect(isEligibleKbMarkdown('text/html', 'a.html')).toBe(false);
  });

  it('builds a page path from visible ancestors only', () => {
    expect(kbPagePath(tree, tree.pages.find((p) => p.id === 'p-onboarding')!)).toBe(
      'guides/ops/Onboarding.md',
    );
    const visibleOnly: KbTree = { ...tree, folders: tree.folders.filter((f) => f.id !== 'hidden') };
    expect(kbPagePath(visibleOnly, tree.pages.find((p) => p.id === 'p-orphan')!)).toBe(
      'Orphan.md',
    );
  });
});
