import type { Plugin } from 'unified';
import type { Root } from 'mdast';

/**
 * Remove the first top-level H1 in the MDX body. The page chrome (DocsContent)
 * always renders the page title as <h1> from frontmatter, so an in-body H1 is
 * a duplicate. Wiki authors conventionally start each page with `# Title`
 * because that's how Obsidian renders titles — this plugin makes both
 * surfaces agree without rewriting the corpus.
 */
export const remarkStripFirstH1: Plugin<[], Root> = () => (tree) => {
  const children = tree.children;
  for (let i = 0; i < children.length; i++) {
    const node = children[i];
    if (node.type === 'heading' && node.depth === 1) {
      children.splice(i, 1);
      return;
    }
  }
};
