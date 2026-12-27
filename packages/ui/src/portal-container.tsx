'use client';

import * as React from 'react';

/**
 * Where floating content mounts.
 *
 * Radix portals land on `document.body` by default, which puts them outside
 * whatever subtree they were raised from. That is usually what you want, and
 * it is exactly wrong where the surrounding subtree redefines the design
 * tokens: a menu raised from a card that is pinned to one colour scheme would
 * resolve its own colours against the app's. Provide a node inside that
 * subtree and the floating content inherits what raised it.
 */
const PortalContainerContext = React.createContext<HTMLElement | null>(null);

export function PortalContainerProvider({
  container,
  children,
}: {
  container: HTMLElement | null;
  children: React.ReactNode;
}) {
  return (
    <PortalContainerContext.Provider value={container}>{children}</PortalContainerContext.Provider>
  );
}

/** The container to portal into, or null for the document body. */
export function usePortalContainer(): HTMLElement | null {
  return React.useContext(PortalContainerContext);
}
