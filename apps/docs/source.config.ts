import { defineConfig, defineDocs } from 'fumadocs-mdx/config';
import { remarkStripFirstH1 } from './lib/remark-strip-first-h1';

export const docs = defineDocs({
  dir: 'content/docs',
});

export const design = defineDocs({
  dir: 'content/design',
});

export default defineConfig({
  mdxOptions: {
    remarkPlugins: [remarkStripFirstH1],
  },
});
