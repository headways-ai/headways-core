import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render } from '@testing-library/react';
import { RichMarkdown } from './rich-markdown';
import { completeMarkdown } from './complete-markdown';

describe('completeMarkdown (streaming preprocessor)', () => {
  it('closes an unterminated code fence', () => {
    const out = completeMarkdown('```ts\nconst a = 1;');
    expect(out.match(/```/g)).toHaveLength(2);
    expect(out.endsWith('```')).toBe(true);
  });

  it('synthesizes a separator for a header-only table', () => {
    const out = completeMarkdown('| Name | Age |');
    expect(out).toMatch(/\|\s*---\s*\|\s*---\s*\|/);
  });

  it('completes a half-written table (header + first data row, no separator)', () => {
    const out = completeMarkdown('| Name | Age |\n| Alice');
    const lines = out.split('\n');
    expect(lines[1]).toMatch(/^\|\s*---\s*\|\s*---\s*\|$/);
  });

  it('leaves an already-complete table untouched', () => {
    const table = '| Name | Age |\n| --- | --- |\n| Alice | 30 |';
    expect(completeMarkdown(table)).toBe(table);
  });

  it('balances unclosed inline marks', () => {
    expect(completeMarkdown('a **bold')).toBe('a **bold**');
    expect(completeMarkdown('a `code')).toBe('a `code`');
    expect(completeMarkdown('a ~~strike')).toBe('a ~~strike~~');
  });

  it('ignores emphasis characters inside code spans', () => {
    expect(completeMarkdown('use `a * b`')).toBe('use `a * b`');
  });
});

describe('RichMarkdown streaming render', () => {
  it('renders a partial code fence as a code block, not raw backticks', () => {
    // The raw fence body must paint immediately: highlighting is async and can
    // fail (e.g. WASM blocked by CSP), and a blank block hides the content.
    const { container } = render(<RichMarkdown source={'```ts\nconst a = 1;'} streaming />);
    expect(container.textContent).not.toContain('```');
    expect(container.textContent).toContain('ts');
    expect(container.textContent).toContain('const a = 1;');
    expect(container.querySelector('p')).toBeNull();
    expect(container).toMatchSnapshot();
  });

  it('renders a half-written table as a table, not raw pipes', () => {
    const { container } = render(<RichMarkdown source={'| Name | Age |\n| Alice'} streaming />);
    expect(container.querySelector('table')).toBeTruthy();
    expect(container.textContent).toContain('Name');
    expect(container).toMatchSnapshot();
  });
});

describe('RichMarkdown persisted (non-streaming) render', () => {
  it('does not alter the source — partial markdown stays raw', () => {
    const { container } = render(<RichMarkdown source={'a **bold'} />);
    // Without streaming, the open mark is not balanced; it renders as literal text.
    expect(container.textContent).toContain('**bold');
    expect(container.querySelector('strong')).toBeNull();
  });

  it('renders a complete document identically with and without streaming', () => {
    const doc = '# Title\n\nSome **bold** text.\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n';
    const persisted = render(<RichMarkdown source={doc} />);
    const streamed = render(<RichMarkdown source={doc} streaming />);
    // data-streaming attribute aside, the inner markdown HTML matches.
    const strip = (html: string) => html.replace(/ data-streaming=""/g, '');
    expect(strip(streamed.container.innerHTML)).toBe(persisted.container.innerHTML);
  });
});

describe('RichMarkdown @-mention pills', () => {
  it('renders @[Name](user:id) as a pill, folding the @ inside', () => {
    const { container } = render(
      <RichMarkdown source={'Hi @[Jane Doe](user:abc123) please review.'} />,
    );
    const pill = container.querySelector('[data-mention="abc123"]');
    expect(pill).toBeTruthy();
    // The @ is inside the pill, not a stray character before it.
    expect(container.textContent).toContain('@Jane Doe');
    expect(container.querySelector('a[href]')).toBeNull();
  });

  it('resolves the mention via resolveMention for name + image', () => {
    const { container } = render(
      <RichMarkdown
        source={'@[Jane](user:u1) and @[Bob](user:u2)'}
        resolveMention={(id) =>
          id === 'u1' ? { name: 'Jane Smith', image: 'https://x/jane.png' } : null
        }
      />,
    );
    const pills = container.querySelectorAll('[data-mention]');
    expect(pills).toHaveLength(2);
    // Resolved name overrides the markdown text.
    expect(pills[0]?.textContent).toContain('Jane Smith');
    // Unresolved falls back to the markdown text.
    expect(pills[1]?.textContent).toContain('Bob');
    // Resolved image renders as an avatar img.
    expect(pills[0]?.querySelector('img[src="https://x/jane.png"]')).toBeTruthy();
  });
});

describe('RichMarkdown file links', () => {
  const resolveFileTarget = (path: string) =>
    path === 'report.md' || path === 'Drafts/spec.md' ? { id: path } : null;
  const onOpenFileTarget = vi.fn();

  beforeEach(() => {
    onOpenFileTarget.mockClear();
  });

  it('renders a ws: link as a clickable button', async () => {
    const { container } = render(
      <RichMarkdown
        source={'See [the spec](ws:Drafts/spec.md) for details.'}
        resolveFileTarget={resolveFileTarget}
        onOpenFileTarget={onOpenFileTarget}
      />,
    );
    const btn = container.querySelector('button');
    expect(btn?.textContent).toBe('the spec');
    fireEvent.click(btn!);
    expect(onOpenFileTarget).toHaveBeenCalledWith({ id: 'Drafts/spec.md' });
  });

  it('renders an unresolved ws: link as dotted-underline text, not a dead anchor', () => {
    const { container } = render(
      <RichMarkdown
        source={'See [gone](ws:deleted.md) here.'}
        resolveFileTarget={resolveFileTarget}
      />,
    );
    expect(container.querySelector('a[href]')).toBeNull();
    expect(container.querySelector('button')).toBeNull();
    expect(container.textContent).toContain('gone');
  });

  it('falls through ws:// (websocket) hrefs to the generic anchor', () => {
    const { container } = render(
      <RichMarkdown
        source={'[sock](ws://example.com/socket)'}
        resolveFileTarget={resolveFileTarget}
      />,
    );
    expect(container.querySelector('a[href="ws://example.com/socket"]')).toBeTruthy();
    expect(container.querySelector('button')).toBeNull();
  });

  it('links a backticked inline code span that fully resolves to a file', async () => {
    const { container } = render(
      <RichMarkdown
        source={'Wrote the file `report.md` for you.'}
        resolveFileTarget={resolveFileTarget}
        onOpenFileTarget={onOpenFileTarget}
      />,
    );
    const btn = container.querySelector('button');
    expect(btn?.textContent).toBe('report.md');
    fireEvent.click(btn!);
    expect(onOpenFileTarget).toHaveBeenCalledWith({ id: 'report.md' });
  });

  it('keeps non-path code spans plain (partial match never links)', () => {
    const { container } = render(
      <RichMarkdown source={'Run `cat report.md` first.'} resolveFileTarget={resolveFileTarget} />,
    );
    expect(container.querySelector('button')).toBeNull();
  });

  it('renders an unresolved backticked path as an ordinary code chip, not nothing', () => {
    const { container } = render(
      <RichMarkdown
        source={'- **`_index.md`, `_log.md`** — all converted; pages in `legal/` are done.'}
        resolveFileTarget={() => null}
      />,
    );
    expect(container.querySelector('button')).toBeNull();
    expect(container.textContent).toContain('_index.md');
    expect(container.textContent).toContain('_log.md');
    expect(container.textContent).toContain('legal/');
  });

  it('links a bare path in plain text when it resolves', async () => {
    const { container } = render(
      <RichMarkdown
        source={'Saved to report.md for review.'}
        resolveFileTarget={resolveFileTarget}
        onOpenFileTarget={onOpenFileTarget}
      />,
    );
    const btn = container.querySelector('button');
    expect(btn?.textContent).toBe('report.md');
    fireEvent.click(btn!);
    expect(onOpenFileTarget).toHaveBeenCalledWith({ id: 'report.md' });
  });

  it('never links a bare path inside a code fence', () => {
    const { container } = render(
      <RichMarkdown source={'```\ncat report.md\n```'} resolveFileTarget={resolveFileTarget} />,
    );
    // The code block's own Copy button exists; no file-link button (which opens
    // a target) may appear.
    expect(onOpenFileTarget).not.toHaveBeenCalled();
    expect(container.textContent).not.toContain('File not found');
  });

  it('never links URL path fragments (example.com/a.md)', () => {
    const { container } = render(
      <RichMarkdown
        source={'Fetched https://example.com/a.md earlier.'}
        resolveFileTarget={resolveFileTarget}
      />,
    );
    expect(container.querySelector('button')).toBeNull();
  });

  it('links a bare path that follows a sentence period', async () => {
    const { container } = render(
      <RichMarkdown
        source={'Saved it. report.md is ready.'}
        resolveFileTarget={resolveFileTarget}
        onOpenFileTarget={onOpenFileTarget}
      />,
    );
    const btn = container.querySelector('button');
    expect(btn?.textContent).toBe('report.md');
    fireEvent.click(btn!);
    expect(onOpenFileTarget).toHaveBeenCalledWith({ id: 'report.md' });
  });

  it('links a single-character basename (x.md)', async () => {
    const { container } = render(
      <RichMarkdown
        source={'Saved x.md for you.'}
        resolveFileTarget={(p) => (p === 'x.md' ? { id: 'x' } : null)}
        onOpenFileTarget={onOpenFileTarget}
      />,
    );
    expect(container.querySelector('button')?.textContent).toBe('x.md');
  });

  it('links a token that follows another skipped occurrence at its own offset', () => {
    // resolve('Drafts/spec.md') is null (tree still loading); the basename
    // 'spec.md' resolves, and its link must mint at ITS offset — not at the
    // earlier same-text position inside the skipped full-path token.
    const { container } = render(
      <RichMarkdown
        source={'Drafts/spec.md and spec.md are saved.'}
        resolveFileTarget={(p) => (p === 'spec.md' ? { id: 's' } : null)}
      />,
    );
    const btns = container.querySelectorAll('button');
    expect(btns).toHaveLength(1);
    const [lead] = Array.from(container.querySelectorAll('p')[0]?.childNodes ?? []);
    expect(lead?.textContent).toBe('Drafts/spec.md and ');
  });

  it('does not mint a link inside an existing link label', () => {
    const { container } = render(
      <RichMarkdown
        source={'[grab report.md here](https://portal.example.com/x)'}
        resolveFileTarget={resolveFileTarget}
      />,
    );
    expect(container.querySelector('a[href="https://portal.example.com/x"]')).toBeTruthy();
    expect(container.querySelector('button')).toBeNull();
  });

  it('decodes percent-encoded ws: hrefs', async () => {
    const { container } = render(
      <RichMarkdown
        source={'[Q3 plan](ws:Q3%20plan.md)'}
        resolveFileTarget={(p) => (p === 'Q3 plan.md' ? { id: 'q3' } : null)}
        onOpenFileTarget={onOpenFileTarget}
      />,
    );
    const btn = container.querySelector('button');
    expect(btn?.textContent).toBe('Q3 plan');
    fireEvent.click(btn!);
    expect(onOpenFileTarget).toHaveBeenCalledWith({ id: 'q3' });
  });

  it('renders quickly on a long path-shaped word run (no regex backtracking)', () => {
    const t0 = performance.now();
    const { container } = render(
      <RichMarkdown source={'a'.repeat(4000) + '.'} resolveFileTarget={resolveFileTarget} />,
    );
    const elapsed = performance.now() - t0;
    expect(container.textContent).toContain('aaaa');
    // The old unbounded regex took >6s on this input; the token scan is linear.
    expect(elapsed).toBeLessThan(2000);
  });

  it('never renders a ws: URL as an image source', () => {
    // No img override — a stripped src falls back to alt text, not a broken <img>.
    const { container } = render(
      <RichMarkdown source={'![shot](ws:Drafts/shot.png)'} resolveFileTarget={resolveFileTarget} />,
    );
    expect(container.querySelector('img')).toBeNull();
    expect(container.textContent).toContain('shot');
  });
});
