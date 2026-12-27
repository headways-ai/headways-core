import { beforeAll, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { CommandMenu, countCommandMenuMatches } from './command-menu';

// jsdom doesn't implement scrollIntoView, which the highlight-follow effect calls.
beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn();
});

const connectors = [
  {
    heading: 'Connectors',
    items: [
      { id: 'google-drive', label: 'Google Drive', keywords: ['google-drive'] },
      { id: 'github', label: 'GitHub', keywords: ['github'] },
    ],
  },
];

describe('CommandMenu filtering', () => {
  it('matches a spaceless query against a multi-word label ("googledr" → "Google Drive")', () => {
    render(<CommandMenu value="googledr" items={connectors} onSelect={() => {}} />);
    expect(screen.getByText('Google Drive')).toBeInTheDocument();
    expect(screen.queryByText('GitHub')).not.toBeInTheDocument();
  });

  it('matches the full spaceless label and the hyphenated key', () => {
    render(<CommandMenu value="googledrive" items={connectors} onSelect={() => {}} />);
    expect(screen.getByText('Google Drive')).toBeInTheDocument();
  });

  it('still does a plain substring match (regression: "git" → "GitHub")', () => {
    render(<CommandMenu value="git" items={connectors} onSelect={() => {}} />);
    expect(screen.getByText('GitHub')).toBeInTheDocument();
    expect(screen.queryByText('Google Drive')).not.toBeInTheDocument();
  });

  it('shows everything when the query is empty', () => {
    render(<CommandMenu value="" items={connectors} onSelect={() => {}} />);
    expect(screen.getByText('Google Drive')).toBeInTheDocument();
    expect(screen.getByText('GitHub')).toBeInTheDocument();
  });
});

describe('countCommandMenuMatches', () => {
  const groups = [
    {
      heading: 'Skills',
      items: [
        { id: 'a', label: 'design-review', keywords: ['Design Review'] },
        { id: 'b', label: 'investor-digest' },
      ],
    },
    { heading: 'More', items: [{ id: 'c', label: 'summarize' }] },
  ];

  it('counts across groups with the same matching the menu renders', () => {
    expect(countCommandMenuMatches(groups, '')).toBe(3);
    expect(countCommandMenuMatches(groups, 'design')).toBe(1);
    expect(countCommandMenuMatches(groups, 'DESIGN REVIEW')).toBe(1);
  });

  it('returns zero for a query nothing matches (the composer zero-match gate)', () => {
    expect(countCommandMenuMatches(groups, 'investor-inspect')).toBe(0);
  });

  it('ignores disabled rows — they render but cannot be committed', () => {
    const withDisabled = [
      { heading: 'Skills', items: [{ id: 'a', label: 'design-review', disabled: true }] },
    ];
    expect(countCommandMenuMatches(withDisabled, 'design')).toBe(0);
  });
});
