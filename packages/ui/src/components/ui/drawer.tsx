import * as React from 'react';
import { createPortal } from 'react-dom';
import { XIcon } from 'lucide-react';
import * as DrawerPrimitive from '@radix-ui/react-dialog';

import { cn } from '../../utils';

function Drawer({ ...props }: React.ComponentProps<typeof DrawerPrimitive.Root>) {
  return <DrawerPrimitive.Root data-slot="drawer" {...props} />;
}

function DrawerTrigger({ ...props }: React.ComponentProps<typeof DrawerPrimitive.Trigger>) {
  return <DrawerPrimitive.Trigger data-slot="drawer-trigger" {...props} />;
}

function DrawerClose({ ...props }: React.ComponentProps<typeof DrawerPrimitive.Close>) {
  return <DrawerPrimitive.Close data-slot="drawer-close" {...props} />;
}

function DrawerPortal({ ...props }: React.ComponentProps<typeof DrawerPrimitive.Portal>) {
  return <DrawerPrimitive.Portal data-slot="drawer-portal" {...props} />;
}

function DrawerOverlay({
  className,
  ...props
}: React.ComponentProps<typeof DrawerPrimitive.Overlay>) {
  return (
    <DrawerPrimitive.Overlay
      data-slot="drawer-overlay"
      className={cn(
        'bg-scrim data-[state=closed]:animate-drawer-overlay-out data-[state=open]:animate-drawer-overlay-in fixed inset-0 z-50',
        className,
      )}
      {...props}
    />
  );
}

function DrawerContent({
  className,
  children,
  side = 'right',
  showCloseButton = true,
  inset,
  style,
  ...props
}: React.ComponentProps<typeof DrawerPrimitive.Content> & {
  side?: 'top' | 'right' | 'bottom' | 'left';
  showCloseButton?: boolean;
  /**
   * Dock the panel `inset` away from its edge (e.g. a sidebar width) instead of
   * flush against it, and tuck it one layer below pinned page chrome (z-29,
   * under a z-30 sidebar) so it slides out from behind the nav. Suppresses the
   * Radix overlay — pair with a non-modal <Drawer> and a custom scrim. The
   * NavDrawer preset wires all of this up.
   */
  inset?: string;
}) {
  return (
    <DrawerPortal>
      {!inset && <DrawerOverlay />}
      <DrawerPrimitive.Content
        data-slot="drawer-content"
        style={inset ? ({ [side]: inset, ...style } as React.CSSProperties) : style}
        className={cn(
          'bg-card fixed flex flex-col gap-4 shadow-lg will-change-transform',
          inset ? 'z-[29]' : 'z-50',
          side === 'right' &&
            'data-[state=closed]:animate-drawer-out-right data-[state=open]:animate-drawer-in-right inset-y-0 right-0 h-full w-3/4 border-l sm:max-w-sm',
          side === 'left' &&
            'data-[state=closed]:animate-drawer-out-left data-[state=open]:animate-drawer-in-left inset-y-0 left-0 h-full w-3/4 border-r sm:max-w-sm',
          side === 'top' &&
            'data-[state=closed]:animate-drawer-out-top data-[state=open]:animate-drawer-in-top inset-x-0 top-0 h-auto border-b',
          side === 'bottom' &&
            'data-[state=closed]:animate-drawer-out-bottom data-[state=open]:animate-drawer-in-bottom inset-x-0 bottom-0 h-auto border-t',
          className,
        )}
        {...props}
      >
        {children}
        {showCloseButton && (
          <DrawerPrimitive.Close className="ring-offset-background focus:ring-ring data-[state=open]:bg-secondary absolute top-4 right-4 rounded-xs opacity-70 transition-opacity hover:opacity-100 focus:ring-2 focus:ring-offset-2 focus:outline-hidden disabled:pointer-events-none">
            <XIcon className="size-4" />
            <span className="sr-only">Close</span>
          </DrawerPrimitive.Close>
        )}
      </DrawerPrimitive.Content>
    </DrawerPortal>
  );
}

function DrawerHeader({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="drawer-header"
      className={cn('flex flex-col gap-1.5 p-4', className)}
      {...props}
    />
  );
}

function DrawerFooter({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="drawer-footer"
      className={cn('mt-auto flex flex-col gap-2 p-4', className)}
      {...props}
    />
  );
}

function DrawerTitle({ className, ...props }: React.ComponentProps<typeof DrawerPrimitive.Title>) {
  return (
    <DrawerPrimitive.Title
      data-slot="drawer-title"
      className={cn('text-foreground font-semibold', className)}
      {...props}
    />
  );
}

function DrawerDescription({
  className,
  ...props
}: React.ComponentProps<typeof DrawerPrimitive.Description>) {
  return (
    <DrawerPrimitive.Description
      data-slot="drawer-description"
      className={cn('text-muted-foreground text-sm', className)}
      {...props}
    />
  );
}

/**
 * Nav-aware drawer preset. Docks beside a left/right sidebar (offset by its
 * width), stays non-modal so the nav and the rest of the app remain clickable,
 * and slides out from *behind* the pinned sidebar. Supplies the offset scrim
 * that Radix omits in non-modal mode (it dims everything past the nav and
 * click-dismisses). Pass the panel body (DrawerHeader/Title/list/etc.) as
 * children; defaults assume a 16rem-wide sidebar pinned at z-30.
 */
function NavDrawer({
  open,
  onOpenChange,
  offset = '16rem',
  side = 'left',
  className,
  children,
  ...contentProps
}: Omit<React.ComponentProps<typeof DrawerContent>, 'side' | 'inset'> & {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  offset?: string;
  side?: 'left' | 'right';
}) {
  // Gate the portal on client mount so SSR never reaches into document.body
  // (the drawer is closed at hydration anyway).
  const [mounted, setMounted] = React.useState(false);
  React.useEffect(() => setMounted(true), []);
  return (
    <>
      {mounted &&
        createPortal(
          <div
            aria-hidden="true"
            onClick={() => onOpenChange(false)}
            style={{ [side]: offset, zIndex: 28 } as React.CSSProperties}
            className={cn(
              'bg-scrim fixed inset-y-0 transition-opacity duration-300 ease-in-out',
              side === 'left' ? 'right-0' : 'left-0',
              open ? 'opacity-100' : 'pointer-events-none opacity-0',
            )}
          />,
          document.body,
        )}
      {/* Non-modal so the nav (and the rest of the app) stay clickable. */}
      <Drawer open={open} onOpenChange={onOpenChange} modal={false}>
        <DrawerContent side={side} inset={offset} className={className} {...contentProps}>
          {children}
        </DrawerContent>
      </Drawer>
    </>
  );
}

export {
  Drawer,
  NavDrawer,
  DrawerTrigger,
  DrawerClose,
  DrawerContent,
  DrawerHeader,
  DrawerFooter,
  DrawerTitle,
  DrawerDescription,
};
