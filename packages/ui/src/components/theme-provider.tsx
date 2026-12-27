/**
 * Theme provider — Headways
 *
 * Custom React provider (replaces next-themes) because apps/web is a React
 * Router SPA, not Next.js. next-themes hides its flash-prevention behind a
 * Next-specific <head> injection. Here we drive the same behavior directly
 * via an inline script (see apps/web/app/root.tsx) plus this provider for
 * runtime updates + localStorage persistence + system-preference following.
 *
 * Public API matches the subset of next-themes we relied on:
 *   <ThemeProvider defaultTheme="light" attribute="data-theme" ...>
 *   useTheme()  →  { theme, resolvedTheme, setTheme, themes }
 *
 * Theme model:
 *   - `theme`         — user choice: 'light' | 'dark' | 'system'
 *   - `resolvedTheme` — concrete applied theme: 'light' | 'dark'
 *
 * Default: 'light' (LIGHT is the default theme; dark is opt-in).
 * Storage key: 'headways-theme' (kept in sync with the inline boot script).
 */

import * as React from 'react';

export type Theme = 'light' | 'dark' | 'system';
export type ResolvedTheme = 'light' | 'dark';

export const THEME_STORAGE_KEY = 'headways-theme';

export interface ThemeProviderProps {
  children: React.ReactNode;
  /** User-visible default if nothing is stored. Defaults to 'light'. */
  defaultTheme?: Theme;
  /** HTML attribute used to broadcast the theme. Default 'data-theme'. */
  attribute?: 'data-theme' | 'class';
  /** Storage key for the persisted user choice. */
  storageKey?: string;
  /** When true, also toggle the `dark` class on <html> (Tailwind compatibility). */
  enableDarkClass?: boolean;
  /** Optional callback whenever the resolved theme changes. */
  onResolvedThemeChange?: (theme: ResolvedTheme) => void;
}

interface ThemeContextValue {
  theme: Theme;
  resolvedTheme: ResolvedTheme;
  setTheme: (theme: Theme) => void;
  themes: Theme[];
}

const ThemeContext = React.createContext<ThemeContextValue | null>(null);

function getSystemTheme(): ResolvedTheme {
  if (typeof window === 'undefined') return 'light';
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function readStoredTheme(storageKey: string, fallback: Theme): Theme {
  if (typeof window === 'undefined') return fallback;
  try {
    const stored = window.localStorage.getItem(storageKey);
    if (stored === 'light' || stored === 'dark' || stored === 'system') return stored;
  } catch {
    // localStorage may be disabled (private mode, sandboxed iframe). Fall through.
  }
  return fallback;
}

function applyTheme(
  resolved: ResolvedTheme,
  attribute: 'data-theme' | 'class',
  enableDarkClass: boolean,
): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (attribute === 'data-theme') {
    root.setAttribute('data-theme', resolved);
  } else {
    root.classList.remove('light', 'dark');
    root.classList.add(resolved);
  }
  if (enableDarkClass) {
    root.classList.toggle('dark', resolved === 'dark');
  }
  // Tells the browser which built-in form controls / scrollbars to render.
  root.style.colorScheme = resolved;
}

export function ThemeProvider({
  children,
  defaultTheme = 'light',
  attribute = 'data-theme',
  storageKey = THEME_STORAGE_KEY,
  enableDarkClass = true,
  onResolvedThemeChange,
}: ThemeProviderProps) {
  // Initialize from storage so the first paint matches the inline boot
  // script (which already wrote the right attribute to <html>).
  const [theme, setThemeState] = React.useState<Theme>(() =>
    readStoredTheme(storageKey, defaultTheme),
  );
  const [systemTheme, setSystemTheme] = React.useState<ResolvedTheme>(() => getSystemTheme());

  const resolvedTheme: ResolvedTheme = theme === 'system' ? systemTheme : theme;

  // Apply on mount + whenever the resolved theme changes.
  React.useEffect(() => {
    applyTheme(resolvedTheme, attribute, enableDarkClass);
    onResolvedThemeChange?.(resolvedTheme);
  }, [resolvedTheme, attribute, enableDarkClass, onResolvedThemeChange]);

  // Listen for system-preference changes when user is on 'system'.
  React.useEffect(() => {
    if (typeof window === 'undefined') return;
    const mql = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (e: MediaQueryListEvent) => {
      setSystemTheme(e.matches ? 'dark' : 'light');
    };
    mql.addEventListener('change', onChange);
    return () => mql.removeEventListener('change', onChange);
  }, []);

  // Cross-tab sync.
  React.useEffect(() => {
    if (typeof window === 'undefined') return;
    const onStorage = (e: StorageEvent) => {
      if (e.key !== storageKey) return;
      const next = e.newValue;
      if (next === 'light' || next === 'dark' || next === 'system') {
        setThemeState(next);
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [storageKey]);

  const setTheme = React.useCallback(
    (next: Theme) => {
      setThemeState(next);
      try {
        window.localStorage.setItem(storageKey, next);
      } catch (e) {
        // Storage unavailable — the toggle still works for this session, but
        // the choice won't survive a reload; surface that for debugging.
        console.warn('theme preference not persisted:', e);
      }
    },
    [storageKey],
  );

  const value = React.useMemo<ThemeContextValue>(
    () => ({ theme, resolvedTheme, setTheme, themes: ['light', 'dark', 'system'] }),
    [theme, resolvedTheme, setTheme],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const ctx = React.useContext(ThemeContext);
  if (ctx) return ctx;
  // Soft fallback so components outside a provider (Storybook stories, etc.)
  // don't explode. Mirrors next-themes' behavior.
  return {
    theme: 'light',
    resolvedTheme: 'light',
    setTheme: () => undefined,
    themes: ['light', 'dark', 'system'],
  };
}

/**
 * Inline script source — runs synchronously in <head> before any CSS paints.
 * Reads the stored preference and writes data-theme/.dark on <html>.
 *
 * Exported so apps can embed it in their HTML shell (see apps/web/app/root.tsx).
 */
export function getThemeBootScript(opts?: { storageKey?: string; defaultTheme?: Theme }): string {
  const storageKey = opts?.storageKey ?? THEME_STORAGE_KEY;
  const defaultTheme = opts?.defaultTheme ?? 'light';
  // IIFE, no external deps, swallow all errors so a broken localStorage
  // never blocks the first paint. JSON.stringify protects against key
  // injection.
  return `(function(){try{var k=${JSON.stringify(storageKey)};var d=${JSON.stringify(defaultTheme)};var s=null;try{s=localStorage.getItem(k);}catch(e){}var t=(s==='light'||s==='dark'||s==='system')?s:d;var r=t;if(t==='system'){r=window.matchMedia&&window.matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light';}var h=document.documentElement;h.setAttribute('data-theme',r);if(r==='dark'){h.classList.add('dark');}else{h.classList.remove('dark');}h.style.colorScheme=r;}catch(e){}})();`;
}
