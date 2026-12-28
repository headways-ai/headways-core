import {
  Avatar,
  AvatarBadge,
  AvatarFallback,
  AvatarGroup,
  AvatarGroupCount,
  AvatarImage,
} from '@repo/ui/avatar';
import type { ComponentDoc } from '../types';

export const doc: ComponentDoc = {
  slug: 'avatar',
  name: 'Avatar',
  lead: 'User or workspace identity image with automatic fallback initials, plus status badge and overlapping group layouts.',
  importStatement: `import {
  Avatar,
  AvatarImage,
  AvatarFallback,
  AvatarBadge,
  AvatarGroup,
  AvatarGroupCount,
  AvatarLabel,
} from '@repo/ui/avatar';`,
  examples: [
    {
      id: 'default',
      title: 'Default',
      whenToUse:
        'Always provide AvatarFallback; it renders while the image loads or when it fails.',
      code: `<Avatar>
  <AvatarImage src="https://github.com/shadcn.png" alt="@shadcn" />
  <AvatarFallback>ES</AvatarFallback>
</Avatar>`,
      render: (
        <Avatar>
          <AvatarFallback>ES</AvatarFallback>
        </Avatar>
      ),
    },
    {
      id: 'sizes',
      title: 'Sizes',
      code: `<Avatar size="sm"><AvatarFallback>S</AvatarFallback></Avatar>
<Avatar><AvatarFallback>M</AvatarFallback></Avatar>
<Avatar size="lg"><AvatarFallback>L</AvatarFallback></Avatar>`,
      render: (
        <div className="flex items-center gap-3">
          <Avatar size="sm">
            <AvatarFallback>S</AvatarFallback>
          </Avatar>
          <Avatar>
            <AvatarFallback>M</AvatarFallback>
          </Avatar>
          <Avatar size="lg">
            <AvatarFallback>L</AvatarFallback>
          </Avatar>
        </div>
      ),
    },
    {
      id: 'badge',
      title: 'With status badge',
      code: `<Avatar>
  <AvatarFallback>ES</AvatarFallback>
  <AvatarBadge className="bg-brand" />
</Avatar>`,
      render: (
        <Avatar>
          <AvatarFallback>ES</AvatarFallback>
          <AvatarBadge className="bg-brand" />
        </Avatar>
      ),
    },
    {
      id: 'group',
      title: 'Avatar group',
      whenToUse: 'Use AvatarGroupCount as the last child to collapse long member lists.',
      code: `<AvatarGroup>
  <Avatar><AvatarFallback>ES</AvatarFallback></Avatar>
  <Avatar><AvatarFallback>MK</AvatarFallback></Avatar>
  <Avatar><AvatarFallback>KH</AvatarFallback></Avatar>
  <AvatarGroupCount>+3</AvatarGroupCount>
</AvatarGroup>`,
      render: (
        <AvatarGroup>
          <Avatar>
            <AvatarFallback>ES</AvatarFallback>
          </Avatar>
          <Avatar>
            <AvatarFallback>MK</AvatarFallback>
          </Avatar>
          <Avatar>
            <AvatarFallback>KH</AvatarFallback>
          </Avatar>
          <AvatarGroupCount>+3</AvatarGroupCount>
        </AvatarGroup>
      ),
    },
  ],
  sizes: {
    columns: ['Size', 'Diameter', 'Fallback font'],
    rows: [
      ['sm', '24px', '12px'],
      ['default', '32px', '14px'],
      ['lg', '40px', '14px'],
    ],
  },
  props: [
    {
      component: 'Avatar',
      props: [
        {
          prop: 'size',
          type: "'sm' | 'default' | 'lg'",
          default: "'default'",
          description: 'Diameter; badge and group counts scale with it.',
        },
      ],
    },
    {
      component: 'AvatarLabel',
      props: [
        { prop: 'name', type: 'string', description: 'Shown beside the avatar.' },
        {
          prop: 'meta',
          type: 'ReactNode',
          description: 'Quieter text after the name: a time, a role, an email.',
        },
        { prop: 'image', type: 'string | null' },
        { prop: 'initials', type: 'string', description: 'Override the derived initials.' },
        { prop: 'size', type: "'sm' | 'default' | 'lg'", default: "'sm'" },
        {
          prop: 'children',
          type: '(avatar: ReactNode) => ReactNode',
          description: 'Wraps the avatar, for a surface that gives it a tooltip of its own.',
        },
      ],
    },
    {
      component: 'AvatarImage',
      props: [
        { prop: 'src', type: 'string', description: 'Image URL.' },
        { prop: 'alt', type: 'string', description: 'Accessible name for the image.' },
      ],
    },
    {
      component: 'AvatarFallback',
      props: [
        {
          prop: 'children',
          type: 'ReactNode',
          description: 'Initials or icon shown while loading or on error.',
        },
      ],
    },
  ],
  accessibility: [
    'AvatarLabel is the row to reach for wherever a name follows a picture: it is the avatar’s own height with the text centred in it, so the name sits on the avatar’s centre line rather than its cap height, and that alignment is decided once rather than per surface.',
    'Provide alt text on AvatarImage when the avatar is the only identity cue.',
    'Fallback initials keep the layout stable when images fail.',
  ],
};
