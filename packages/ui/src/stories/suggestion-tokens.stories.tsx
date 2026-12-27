import * as React from 'react';
import type { Meta, StoryObj } from '@storybook/react';

/* ────────────────────────────────────────────────────────────────────────────
 * Suggestion-surface design-token swatch grid.
 *
 * Renders every token that the multiplayer-AI surfaces depend on, side-by-side
 * in light and dark, so designers can eyeball contrast and tuning without
 * spinning up the live editor. Values are read at runtime from the document
 * so this stays in sync with theme.css automatically.
 * ────────────────────────────────────────────────────────────────────────── */

const SUGGESTION_TOKENS = [
  '--background-suggestion-accepted',
  '--brand-default',
  '--brand-200',
  '--background-card',
  '--border-default',
] as const;

type TokenName = (typeof SUGGESTION_TOKENS)[number];

function useResolvedToken(token: TokenName, themeRef: React.RefObject<HTMLDivElement | null>) {
  const [value, setValue] = React.useState<string>('');
  React.useEffect(() => {
    const el = themeRef.current;
    if (!el) return;
    const raf = requestAnimationFrame(() => {
      const v = getComputedStyle(el).getPropertyValue(token).trim();
      setValue(v);
    });
    return () => cancelAnimationFrame(raf);
  }, [token, themeRef]);
  return value;
}

function Swatch({
  token,
  themeRef,
}: {
  token: TokenName;
  themeRef: React.RefObject<HTMLDivElement | null>;
}) {
  const value = useResolvedToken(token, themeRef);
  return (
    <div className="border-default bg-background flex items-center gap-3 rounded-md border p-3">
      <div
        className="border-default h-12 w-12 shrink-0 rounded-sm border"
        style={{ background: `var(${token})` }}
        aria-hidden="true"
      />
      <div className="min-w-0 flex-1">
        <div className="text-foreground truncate font-mono text-xs font-semibold">{token}</div>
        <div className="text-foreground-lighter text-2xs truncate font-mono">{value || '…'}</div>
      </div>
    </div>
  );
}

function ContrastSample({ themeRef }: { themeRef: React.RefObject<HTMLDivElement | null> }) {
  // Eyeball-check: sample text rendered on the accepted-suggestion surface
  // exactly the way ChangeHighlightOverlay paints it (mix-blend-multiply).
  return (
    <div className="border-default bg-card rounded-md border p-3">
      <div className="text-foreground-lighter text-2xs mb-2 font-semibold tracking-wide uppercase">
        Contrast sample (text on accepted-suggestion surface)
      </div>
      <pre className="text-foreground font-mono text-xs leading-relaxed whitespace-pre-wrap">
        {'Trigger this skill whenever a user asks about '}
        <span
          style={{
            backgroundColor: 'var(--background-suggestion-accepted)',
            mixBlendMode: 'multiply',
            borderRadius: 2,
            padding: '0 2px',
          }}
        >
          onboarding
        </span>
        {' or initial setup.'}
      </pre>
      {/* Touch themeRef so React doesn't optimize the prop away in prod. */}
      <span hidden ref={themeRef as React.RefObject<HTMLSpanElement>} />
    </div>
  );
}

function ThemeColumn({ label, dark }: { label: string; dark: boolean }) {
  const ref = React.useRef<HTMLDivElement | null>(null);
  return (
    <div
      ref={ref}
      className={(dark ? 'dark ' : '') + 'bg-background text-foreground rounded-md p-4'}
      style={{ width: 380 }}
    >
      <div className="text-foreground-lighter text-2xs mb-3 font-semibold tracking-wide uppercase">
        {label}
      </div>
      <div className="flex flex-col gap-2">
        {SUGGESTION_TOKENS.map((token) => (
          <Swatch key={token} token={token} themeRef={ref} />
        ))}
        <div className="mt-2">
          <ContrastSample themeRef={ref} />
        </div>
      </div>
    </div>
  );
}

function SuggestionTokensGrid() {
  return (
    <div className="flex gap-4">
      <ThemeColumn label="Light" dark={false} />
      <ThemeColumn label="Dark" dark={true} />
    </div>
  );
}

const meta = {
  title: 'Tokens/SuggestionSurfaces',
  component: SuggestionTokensGrid,
  parameters: { layout: 'centered' },
} satisfies Meta<typeof SuggestionTokensGrid>;

export default meta;
type Story = StoryObj<typeof meta>;

export const SideBySide: Story = {};
