import { design, docs } from 'collections/server';
import { loader } from 'fumadocs-core/source';

export const docsSource = loader({
  baseUrl: '/docs',
  source: docs.toFumadocsSource(),
});

export const designSource = loader({
  baseUrl: '/design',
  source: design.toFumadocsSource(),
});
