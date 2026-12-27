import * as React from 'react';
import type { Meta, StoryObj } from '@storybook/react';

/* ────────────────────────────────────────────────────────────────────────────
 * --background-suggestion-accepted: design-token confirmation story.
 *
 * The token lives in @repo/ui/theme.css. The real overlay component lives in
 * apps/web/app/components/skills/ChangeHighlightOverlay.tsx; importing across
 * the app boundary breaks monorepo isolation, so this story renders a
 * standalone preview that shares the same visual recipe (absolute span +
 * mix-blend-multiply over mono text).
 * ────────────────────────────────────────────────────────────────────────── */

const BODY = `# When to use

Trigger this skill whenever a user asks about onboarding.

## Steps

1. Greet the user.
2. Ask which feature they want help with.
3. Link the matching doc page.
`;

function SuggestionAcceptedDemo() {
  // Compose a highlight as a span that wraps the changed phrase. The real
  // overlay uses absolute spans + Range.getClientRects() for multi-line
  // ranges, but for a single-line preview an inline wrap is equivalent.
  return (
    <div
      className="bg-card text-foreground rounded-md border p-4 font-mono text-xs leading-relaxed whitespace-pre-wrap"
      style={{ width: 540 }}
    >
      {`# When to use\n\nTrigger this skill whenever a user asks about `}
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
      {`.\n\n## Steps\n\n1. Greet the user.\n2. Ask which feature they want help with.\n3. Link the matching doc page.\n`}
      <span className="text-foreground-lighter mt-4 block">
        Token preview: <code>--background-suggestion-accepted</code>
      </span>
    </div>
  );
}

const meta: Meta<typeof SuggestionAcceptedDemo> = {
  title: 'Skills/ChangeHighlightToken',
  component: SuggestionAcceptedDemo,
  parameters: { layout: 'centered' },
};

export default meta;
type Story = StoryObj<typeof SuggestionAcceptedDemo>;

export const Light: Story = {
  render: () => <SuggestionAcceptedDemo />,
};

export const Dark: Story = {
  render: () => (
    <div className="dark bg-background p-8">
      <SuggestionAcceptedDemo />
    </div>
  ),
};

// Silence "unused" tripwire. BODY is the canonical source of truth for the
// demo string; keep it adjacent for designers reading the story.
void BODY;
