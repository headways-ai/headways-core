'use client';

import * as React from 'react';
import * as AvatarPrimitive from '@radix-ui/react-avatar';

import { cn } from '../../utils';
import { initialsFromLabel } from './chip';

function Avatar({
  className,
  size = 'default',
  ...props
}: React.ComponentProps<typeof AvatarPrimitive.Root> & {
  size?: 'default' | 'sm' | 'lg';
}) {
  return (
    <AvatarPrimitive.Root
      data-slot="avatar"
      data-size={size}
      className={cn(
        'group/avatar relative flex size-8 shrink-0 rounded-full select-none data-[size=lg]:size-10 data-[size=sm]:size-6',
        className,
      )}
      {...props}
    />
  );
}

function AvatarImage({ className, ...props }: React.ComponentProps<typeof AvatarPrimitive.Image>) {
  return (
    <AvatarPrimitive.Image
      data-slot="avatar-image"
      className={cn('aspect-square size-full overflow-hidden rounded-full object-cover', className)}
      {...props}
    />
  );
}

function AvatarFallback({
  className,
  ...props
}: React.ComponentProps<typeof AvatarPrimitive.Fallback>) {
  return (
    <AvatarPrimitive.Fallback
      data-slot="avatar-fallback"
      className={cn(
        // The brand fill's own foreground, which is the pairing the palette
        // guarantees in both schemes. brand-200 is a light tint, and on the
        // light theme's darker brand it reads at 2.9:1.
        'bg-primary text-primary-foreground flex size-full items-center justify-center rounded-full text-sm font-semibold group-data-[size=sm]/avatar:text-xs',
        className,
      )}
      {...props}
    />
  );
}

function AvatarBadge({ className, ...props }: React.ComponentProps<'span'>) {
  return (
    <span
      data-slot="avatar-badge"
      className={cn(
        'bg-primary text-primary-foreground ring-background absolute top-0 right-0 z-10 inline-flex items-center justify-center rounded-full ring-2 select-none',
        'group-data-[size=sm]/avatar:size-2 group-data-[size=sm]/avatar:[&>svg]:hidden',
        'group-data-[size=default]/avatar:size-2.5 group-data-[size=default]/avatar:[&>svg]:size-2',
        'group-data-[size=lg]/avatar:size-3 group-data-[size=lg]/avatar:[&>svg]:size-2',
        className,
      )}
      {...props}
    />
  );
}

function AvatarGroup({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="avatar-group"
      className={cn(
        'group/avatar-group *:data-[slot=avatar]:ring-background flex -space-x-2 *:data-[slot=avatar]:ring-2',
        className,
      )}
      {...props}
    />
  );
}

function AvatarGroupCount({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="avatar-group-count"
      className={cn(
        'bg-muted text-muted-foreground ring-background relative flex size-8 shrink-0 items-center justify-center rounded-full text-sm ring-2 group-has-data-[size=lg]/avatar-group:size-10 group-has-data-[size=sm]/avatar-group:size-6 [&>svg]:size-4 group-has-data-[size=lg]/avatar-group:[&>svg]:size-5 group-has-data-[size=sm]/avatar-group:[&>svg]:size-3',
        className,
      )}
      {...props}
    />
  );
}

/**
 * Someone's avatar with their name beside it, and optionally a second, quieter
 * piece of text after it: a time, a role, an email.
 *
 * The row is the avatar's own height with its text centred in it, so the name
 * sits on the avatar's centre line rather than its cap height. Use this
 * anywhere a name follows a picture, so that alignment is decided once.
 */
function AvatarLabel({
  name,
  meta,
  image,
  initials,
  size = 'sm',
  className,
  children,
  ...props
}: Omit<React.ComponentProps<'div'>, 'children'> & {
  name: string;
  /** Quieter text after the name. */
  meta?: React.ReactNode;
  image?: string | null;
  /** Override the derived initials. */
  initials?: string;
  size?: 'default' | 'sm' | 'lg';
  /** Wraps the avatar, for a surface that gives it a tooltip of its own. */
  children?: (avatar: React.ReactNode) => React.ReactNode;
}) {
  const avatar = (
    <Avatar size={size}>
      {image ? <AvatarImage src={image} alt="" /> : null}
      <AvatarFallback>{initials ?? initialsFromLabel(name)}</AvatarFallback>
    </Avatar>
  );
  return (
    <div
      data-slot="avatar-label"
      data-size={size}
      className={cn(
        'flex min-w-0 items-center gap-2 data-[size=default]:h-8 data-[size=lg]:h-10 data-[size=sm]:h-6',
        className,
      )}
      {...props}
    >
      {children ? children(avatar) : avatar}
      <span className="text-foreground truncate text-sm font-semibold">{name}</span>
      {meta ? <span className="text-foreground-muted text-2xs shrink-0">{meta}</span> : null}
    </div>
  );
}

export {
  Avatar,
  AvatarImage,
  AvatarFallback,
  AvatarBadge,
  AvatarGroup,
  AvatarGroupCount,
  AvatarLabel,
};
