import {
  Badge,
  BADGE_SEMANTIC_VARIANTS,
  BADGE_PALETTE_VARIANTS,
  type BadgeVariant,
} from '@repo/ui/badge';
import type { ComponentDoc } from '../types';

// Derived from the badge recipe maps (single source of truth) so adding or
// removing a variant in @repo/ui flows into this showcase automatically.
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

const galleryCode = (variants: readonly string[]) =>
  variants.map((v) => `<Badge variant="${v}">${cap(v)}</Badge>`).join('\n');

const gallery = (variants: readonly BadgeVariant[]) => (
  <div className="flex flex-wrap items-center gap-2">
    {variants.map((v) => (
      <Badge key={v} variant={v}>
        {cap(v)}
      </Badge>
    ))}
  </div>
);

const quotedUnion = (variants: readonly string[]) => variants.map((v) => `'${v}'`).join(' | ');

export const doc: ComponentDoc = {
  slug: 'badge',
  name: 'Badge',
  lead: 'Compact label for statuses, counts and categories. Semantic variants communicate state; palette variants color-code arbitrary categories.',
  importStatement: "import { Badge } from '@repo/ui/badge';",
  examples: [
    {
      id: 'semantic',
      title: 'Semantic variants',
      whenToUse:
        'Reach for a semantic variant when the badge communicates state: success for healthy, warning for at-risk, destructive for failing, muted for low-emphasis.',
      code: galleryCode(BADGE_SEMANTIC_VARIANTS),
      render: gallery(BADGE_SEMANTIC_VARIANTS),
    },
    {
      id: 'palette',
      title: 'Palette variants',
      whenToUse:
        'Use palette colors to distinguish categories with no inherent state, like tags or workspace labels. The five hues map to the categorical chart palette; slate is a neutral.',
      code: galleryCode(BADGE_PALETTE_VARIANTS),
      render: gallery(BADGE_PALETTE_VARIANTS),
    },
    {
      id: 'sizes',
      title: 'Sizes',
      code: `<Badge size="sm">Small</Badge>
<Badge>Default</Badge>
<Badge size="lg">Large</Badge>`,
      render: (
        <div className="flex flex-wrap items-center gap-2">
          <Badge size="sm">Small</Badge>
          <Badge>Default</Badge>
          <Badge size="lg">Large</Badge>
        </div>
      ),
    },
    {
      id: 'as-child',
      title: 'As link',
      whenToUse: 'asChild turns a badge into a navigable element while keeping badge styling.',
      code: `<Badge asChild variant="outline">
  <a href="/tags/design">design</a>
</Badge>`,
      render: (
        <Badge asChild variant="outline">
          <a href="/tags/design">design</a>
        </Badge>
      ),
    },
  ],
  sizes: {
    columns: ['Size', 'Padding', 'Font'],
    rows: [
      ['sm', '4px horizontal, 1px vertical', '12px'],
      ['default', '4px horizontal, 1px vertical', '14px'],
      ['lg', '8px horizontal, 2px vertical', '14px'],
    ],
  },
  props: [
    {
      component: 'Badge',
      props: [
        {
          prop: 'variant',
          type: `semantic (${quotedUnion(BADGE_SEMANTIC_VARIANTS)}) | palette (${quotedUnion(BADGE_PALETTE_VARIANTS)}) | 'link'`,
          default: "'default'",
          description: 'Semantic state or palette category color.',
        },
        {
          prop: 'size',
          type: "'sm' | 'default' | 'lg'",
          default: "'default'",
          description: 'Padding and font scale.',
        },
        {
          prop: 'asChild',
          type: 'boolean',
          default: 'false',
          description: 'Render styles on the child element.',
        },
      ],
    },
  ],
  accessibility: [
    'Badges are presentational; do not rely on color alone to communicate state.',
    'When rendered as a link via asChild, hover and focus styles apply automatically.',
  ],
};
