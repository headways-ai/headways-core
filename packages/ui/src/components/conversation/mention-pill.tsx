import * as React from 'react';

import { cn } from '../../utils';
import { Badge, badgeVariants } from '../ui/badge';
import { initialsFromLabel, isAgentMentionLabel } from '../ui/chip';

// Mention pill for rendered agent output — mirrors the composer's @-mention
// chip: a neutral high-contrast pill with a leading avatar for teammates
// (photo or brand-tinted initials) + the name. The agent pill is text-only.

const MENTION_PILL = cn(
  badgeVariants({ variant: 'white' }),
  'p-1',
  'relative align-middle leading-none',
  'dark:border-(--badge-black-border) dark:bg-(--badge-black-bg) dark:text-(--foreground-contrast)',
);

function PillAvatar({ name, image }: { name: string; image?: string | null }) {
  const box =
    'inline-flex items-center justify-center size-4 rounded-full overflow-hidden flex-none text-2xs font-semibold leading-none';
  if (image) {
    return (
      <span aria-hidden="true" className={box}>
        <img src={image} alt="" className="size-full object-cover" />
      </span>
    );
  }
  return (
    <span aria-hidden="true" className={cn(box, 'bg-brand text-brand-200')}>
      {initialsFromLabel(name)}
    </span>
  );
}

export interface MentionPillProps {
  /** The mentioned user's id (from the `user:<id>` href). */
  userId: string;
  /** Display name; rendered as the pill label. */
  name: string;
  /** Optional avatar image URL. */
  image?: string | null;
  className?: string;
}

export function MentionPill({ userId, name, image, className }: MentionPillProps) {
  const bareName = name.replace(/^@/, '');
  const isAgent = isAgentMentionLabel(name);
  return (
    <Badge
      data-mention={userId}
      variant="white"
      className={cn(MENTION_PILL, className)}
      contentEditable={false}
    >
      {isAgent ? null : <PillAvatar name={name} image={image} />}
      <span>{isAgent ? `@${bareName}` : name}</span>
    </Badge>
  );
}
