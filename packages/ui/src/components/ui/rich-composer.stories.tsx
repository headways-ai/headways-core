import * as React from 'react';
import type { Meta, StoryObj } from '@storybook/react';
import { AtSign, Plug } from 'lucide-react';

import {
  RichComposer,
  type RichComposerHandle,
  type ComposerToken,
  type ComposerValue,
} from './rich-composer';
import { Chip } from './chip';
import { Button } from './button';

// Story-local copy of the canonical Skill glyph (apps/web/app/ui/icons.tsx
// SparkIcon) — packages/ui can't import app code, and skills must not render
// as lucide Sparkles anywhere.
function SparkIcon() {
  return (
    <svg
      width={16}
      height={16}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      aria-hidden
    >
      <path d="M8 2v3M8 11v3M2 8h3M11 8h3M3.7 3.7l2.1 2.1M10.2 10.2l2.1 2.1M3.7 12.3l2.1-2.1M10.2 5.8l2.1-2.1" />
    </svg>
  );
}

const meta = {
  title: 'UI/RichComposer',
  component: RichComposer,
  parameters: { layout: 'padded' },
} satisfies Meta<typeof RichComposer>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Shared card shell so the editor reads like the composer it powers. */
function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="border-default bg-card focus-within:border-control-focus focus-within:ring-ring max-w-[640px] rounded-2xl border p-4 shadow-md focus-within:ring-2">
      {children}
    </div>
  );
}

export const Default: Story = {
  render: () => {
    const [value, setValue] = React.useState<ComposerValue | null>(null);
    return (
      <div className="flex flex-col gap-3">
        <Shell>
          <RichComposer
            ariaLabel="New task composer"
            placeholder="Describe a task…"
            onChange={setValue}
            onSubmit={(v) => alert(`Submit: ${v.text}`)}
          />
        </Shell>
        <pre className="text-foreground-muted text-2xs whitespace-pre-wrap">
          {value ? JSON.stringify(value, null, 2) : 'Start typing…'}
        </pre>
      </div>
    );
  },
};

export const WithTokens: Story = {
  render: () => {
    const ref = React.useRef<RichComposerHandle>(null);
    // Pre-seed the live editor on mount so the tokens are real, atomic chips
    // (Backspace-to-delete, serialize) rather than a static showcase.
    React.useEffect(() => {
      ref.current?.insertToken({ type: 'skill', id: 'design-review', label: '/design-review' });
      ref.current?.insertToken({ type: 'mention', id: 'kevin', label: '@Kevin' });
      ref.current?.insertToken({ type: 'mention', id: 'headways-agent', label: '@HEADWAYS' });
      ref.current?.insertToken({ type: 'connector', id: 'figma', label: 'Figma' });
    }, []);
    return (
      <div className="flex flex-col gap-3">
        <Shell>
          <RichComposer ref={ref} ariaLabel="New task composer" placeholder="Describe a task…" />
        </Shell>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-foreground-muted text-2xs">Chip styles:</span>
          <Chip variant="skill" icon={<SparkIcon />} label="/design-review" />
          <Chip variant="mention" icon={<AtSign />} label="@Kevin" />
          <Chip variant="connector" icon={<Plug />} label="Figma" />
        </div>
      </div>
    );
  },
};

export const InsertViaRef: Story = {
  render: () => {
    const ref = React.useRef<RichComposerHandle>(null);
    const insert = (token: ComposerToken) => ref.current?.insertToken(token);
    return (
      <div className="flex flex-col gap-3">
        <Shell>
          <RichComposer
            ref={ref}
            ariaLabel="New task composer"
            placeholder="Insert tokens with the buttons below…"
          />
        </Shell>
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="outline"
            onClick={() => insert({ type: 'skill', id: 'design-review', label: '/design-review' })}
          >
            Insert skill
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => insert({ type: 'mention', id: 'kevin', label: '@Kevin' })}
          >
            Insert mention
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => insert({ type: 'connector', id: 'figma', label: 'Figma' })}
          >
            Insert connector
          </Button>
          <Button size="sm" variant="ghost" onClick={() => ref.current?.clear()}>
            Clear
          </Button>
        </div>
      </div>
    );
  },
};
