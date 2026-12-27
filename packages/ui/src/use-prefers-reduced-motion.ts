'use client';

import * as React from 'react';

/**
 * usePrefersReducedMotion — SSR-safe hook that returns `true` until the
 * client mounts, then mirrors the `prefers-reduced-motion: reduce` media
 * query. Defaulting to `true` avoids any flash of animation before the
 * media query has been evaluated.
 *
 * Shared by MetricCard, PageSidebar, and any other component that drives
 * a JS animation (framer-motion springs, recharts draw-on, etc.).
 */
export function usePrefersReducedMotion(): boolean {
  const [prefers, setPrefers] = React.useState(true);
  React.useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setPrefers(mq.matches);
    const onChange = () => setPrefers(mq.matches);
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);
  return prefers;
}
