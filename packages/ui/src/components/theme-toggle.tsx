/**
 * Theme toggle — Headways
 *
 * Dropdown with Light / Dark / System options. Uses semantic tokens only
 * (Button + DropdownMenu primitives from @repo/ui). Mounts anywhere; the
 * canonical home is the sidebar footer next to the user menu.
 */

import * as React from 'react';
import { MonitorIcon, MoonIcon, SunIcon } from 'lucide-react';

import { cn } from '../utils';
import { Button } from './ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from './ui/dropdown-menu';
import { type Theme, useTheme } from './theme-provider';

interface ThemeToggleProps {
  className?: string;
  /** Size of the trigger button. Matches Button sizes. */
  size?: 'xs' | 'sm' | 'default';
  /** Accessible label for the trigger. */
  label?: string;
  /** Hide the system option (use when system-following is undesirable). */
  hideSystem?: boolean;
}

const OPTIONS: {
  value: Theme;
  label: string;
  Icon: React.ComponentType<{ className?: string }>;
}[] = [
  { value: 'light', label: 'Light', Icon: SunIcon },
  { value: 'dark', label: 'Dark', Icon: MoonIcon },
  { value: 'system', label: 'System', Icon: MonitorIcon },
];

export function ThemeToggle({
  className,
  size = 'sm',
  label = 'Toggle theme',
  hideSystem = false,
}: ThemeToggleProps) {
  const { theme, resolvedTheme, setTheme } = useTheme();
  const options = hideSystem ? OPTIONS.filter((o) => o.value !== 'system') : OPTIONS;

  // Visual icon reflects the *resolved* theme so the trigger always matches
  // what's actually on screen, even when the user picked "System".
  const TriggerIcon = resolvedTheme === 'dark' ? MoonIcon : SunIcon;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size={size}
          className={cn('text-muted-foreground', className)}
          aria-label={label}
          title={label}
        >
          <TriggerIcon className="size-4" />
          <span className="sr-only">{label}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {options.map(({ value, label: optLabel, Icon }) => (
          <DropdownMenuItem
            key={value}
            onSelect={() => setTheme(value)}
            data-active={theme === value || undefined}
            className={cn(theme === value && 'bg-accent font-semibold')}
          >
            <Icon className="size-4" />
            <span>{optLabel}</span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
