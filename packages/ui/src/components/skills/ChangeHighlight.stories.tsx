import * as React from 'react';
import type { Meta, StoryObj } from '@storybook/react';

/* ────────────────────────────────────────────────────────────────────────────
 * Visual reference for the ChangeHighlightOverlay surface.
 *
 * The real overlay (apps/web/app/components/skills/ChangeHighlightOverlay.tsx)
 * uses absolutely-positioned spans driven by Range.getClientRects() to paint
 * accepted-suggestion ranges over a contenteditable region. That behavior is
 * not exercised here.
 *
 * This story renders a static <pre> block with hand-positioned <span> overlays
 * so designers can QA the painted result against the file viewport's mono
 * type and the --background-suggestion-accepted token, in light and dark.
 * ────────────────────────────────────────────────────────────────────────── */

const BODY = [
  '# When to use',
  '',
  'Trigger this skill whenever a user asks about onboarding.',
  '',
  '## Steps',
  '',
  '1. Greet the user warmly and confirm the workspace they are in.',
  '2. Ask which feature they want help with first.',
  '3. Link the matching doc page and offer to walk them through it.',
  '',
  '## Notes',
  '',
  'Stay concise. Keep replies under three short paragraphs.',
].join('\n');

function HighlightSpan({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <span
      className={className}
      style={{
        backgroundColor: 'var(--background-suggestion-accepted)',
        mixBlendMode: 'multiply',
        borderRadius: 2,
        padding: '0 2px',
      }}
    >
      {children}
    </span>
  );
}

function HangingChip() {
  return (
    <span
      className="border-default bg-card text-foreground text-2xs ml-1 inline-flex h-4 items-center gap-1 rounded-sm border px-1 align-middle font-semibold shadow-sm"
      aria-hidden="true"
    >
      <span
        className="inline-block h-1.5 w-1.5 rounded-full"
        style={{ backgroundColor: 'var(--brand-default)' }}
      />
      AI
    </span>
  );
}

function ChangeHighlightDemo({ mode }: { mode: 'single' | 'multi' | 'adjacent' | 'with-tag' }) {
  return (
    <div
      className="bg-card border-default text-foreground rounded-md border p-4"
      style={{ width: 620 }}
    >
      <div className="text-foreground-lighter text-2xs mb-3 font-semibold tracking-wide uppercase">
        {mode === 'single' && 'Single-line highlight'}
        {mode === 'multi' && 'Multi-line highlight'}
        {mode === 'adjacent' && 'Two adjacent highlights'}
        {mode === 'with-tag' && 'Highlight + hanging tag'}
      </div>
      <pre className="font-mono text-xs leading-relaxed whitespace-pre-wrap">
        {mode === 'single' && (
          <>
            {'# When to use\n\nTrigger this skill whenever a user asks about '}
            <HighlightSpan>onboarding</HighlightSpan>
            {`.\n\n## Steps\n\n1. Greet the user warmly.\n2. Ask which feature they want help with.\n3. Link the matching doc page.\n`}
          </>
        )}
        {mode === 'multi' && (
          <>
            {'# When to use\n\nTrigger this skill whenever a user asks about onboarding.\n\n'}
            <HighlightSpan>
              {
                '## Steps\n\n1. Greet the user warmly and confirm the workspace they are in.\n2. Ask which feature they want help with first.'
              }
            </HighlightSpan>
            {'\n3. Link the matching doc page and offer to walk them through it.\n'}
          </>
        )}
        {mode === 'adjacent' && (
          <>
            {'# When to use\n\nTrigger this skill whenever a user asks about '}
            <HighlightSpan>onboarding</HighlightSpan>
            {' or '}
            <HighlightSpan>initial setup</HighlightSpan>
            {`.\n\n## Steps\n\n1. Greet the user.\n2. Link the matching doc page.\n`}
          </>
        )}
        {mode === 'with-tag' && (
          <>
            {'# When to use\n\nTrigger this skill whenever a user asks about '}
            <HighlightSpan>onboarding</HighlightSpan>
            <HangingChip />
            {`.\n\n## Steps\n\n1. Greet the user.\n2. Link the matching doc page.\n`}
          </>
        )}
      </pre>
      {/* Silence unused-import tripwires for designers reading the file. */}
      <span hidden>{BODY}</span>
    </div>
  );
}

const meta = {
  title: 'Skills/ChangeHighlight',
  component: ChangeHighlightDemo,
  parameters: { layout: 'centered' },
} satisfies Meta<typeof ChangeHighlightDemo>;

export default meta;
type Story = StoryObj<typeof meta>;

export const SingleLine: Story = { args: { mode: 'single' } };
export const MultiLine: Story = { args: { mode: 'multi' } };
export const AdjacentHighlights: Story = { args: { mode: 'adjacent' } };
export const WithHangingTag: Story = { args: { mode: 'with-tag' } };

export const DarkSingleLine: Story = {
  args: { mode: 'single' },
  render: (args) => (
    <div className="dark bg-background p-8">
      <ChangeHighlightDemo {...args} />
    </div>
  ),
};

export const DarkMultiLine: Story = {
  args: { mode: 'multi' },
  render: (args) => (
    <div className="dark bg-background p-8">
      <ChangeHighlightDemo {...args} />
    </div>
  ),
};
