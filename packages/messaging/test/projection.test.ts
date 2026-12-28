import { describe, expect, it } from 'vitest';
import {
  MAX_PARTS,
  MAX_POST_CHARS,
  noticeText,
  projectMessage,
  splitText,
  toSlackBlocks,
  toSlackMrkdwn,
  visibleText,
} from '../src/projection.js';

describe('author attribution', () => {
  it('labels mirrored human turns but posts assistant prose as written', () => {
    expect(
      projectMessage({
        author: { kind: 'human', userId: 'u1', displayName: 'Ada' },
        body: { text: 'hi' },
      }),
    ).toEqual([{ text: 'Ada: hi', partIndex: 0, partCount: 1 }]);
    expect(
      projectMessage({ author: { kind: 'human', userId: 'u1' }, body: { text: 'hi' } }),
    ).toEqual([{ text: 'Member: hi', partIndex: 0, partCount: 1 }]);
    expect(projectMessage({ author: { kind: 'assistant' }, body: { text: 'hello' } })).toEqual([
      { text: 'hello', partIndex: 0, partCount: 1 },
    ]);
  });
});

describe('visible text extraction', () => {
  it('keeps ordinary prose', () => {
    expect(visibleText({ text: '  hello  ' })).toBe('hello');
    expect(visibleText('plain string')).toBe('plain string');
  });

  it('never projects tool, system or empty bodies as text', () => {
    expect(visibleText({ type: 'tool_call', name: 'shell' })).toBe('');
    expect(visibleText({ text: '' })).toBe('');
    expect(visibleText(null)).toBe('');
    expect(visibleText({ text: 42 })).toBe('');
  });
});

describe('message projection', () => {
  it('posts prose with an explicit author label', () => {
    const posts = projectMessage({
      author: { kind: 'human', userId: 'u1', displayName: 'Ada' },
      body: { text: 'Deploy is green' },
    });
    expect(posts).toEqual([{ text: 'Ada: Deploy is green', partIndex: 0, partCount: 1 }]);
  });

  it('drops a message with nothing visible to say', () => {
    expect(
      projectMessage({ author: { kind: 'assistant' }, body: { type: 'tool_result' } }),
    ).toEqual([]);
  });

  it('does not post a bare label for whitespace-only content', () => {
    expect(projectMessage({ author: { kind: 'assistant' }, body: { text: '   ' } })).toEqual([]);
  });
});

describe('deterministic parts', () => {
  it('splits on code points without breaking surrogate pairs', () => {
    const emoji = '😀'.repeat(3);
    const parts = splitText(emoji, 2);
    expect(parts).toEqual(['😀😀', '😀']);
    expect(parts.join('')).toBe(emoji);
  });

  it('keeps a short message in one part', () => {
    expect(splitText('short', MAX_POST_CHARS)).toEqual(['short']);
  });

  it('caps the number of parts rather than posting unboundedly', () => {
    const huge = 'a'.repeat(MAX_POST_CHARS * (MAX_PARTS + 3));
    expect(splitText(huge)).toHaveLength(MAX_PARTS);
  });

  it('produces the same parts on repeated projection', () => {
    const message = {
      author: { kind: 'human' as const, userId: 'u1', displayName: 'Ada' },
      body: { text: 'x'.repeat(MAX_POST_CHARS + 10) },
    };
    expect(projectMessage(message)).toEqual(projectMessage(message));
    expect(projectMessage(message)).toHaveLength(2);
  });
});

describe('fixed notice copy', () => {
  it('explains the missing prerequisite without quoting any message', () => {
    const unbound = noticeText('slack_unbound_channel');
    expect(unbound).toMatch(/not connected/i);
    expect(unbound).toMatch(/Settings/);
    expect(noticeText('teams_empty_mention')).toMatch(/question/i);
  });
});

// ── Delegated provenance ─────────────────────────────────────────

import {
  delegatedAccessProvenance,
  delegatedProvenance,
  withDelegatedProvenance,
} from '../src/projection.js';

describe('delegated provenance', () => {
  it('names the source and the member whose access surfaced it', () => {
    expect(
      delegatedProvenance({ sourceLabel: 'Q3 runbook.docx', memberDisplayName: 'Fixture Member' }),
    ).toBe("Source: Q3 runbook.docx — surfaced through Fixture Member's Microsoft access.");
  });

  it('refuses to render an unattributed delegated answer', () => {
    expect(
      delegatedProvenance({ sourceLabel: '', memberDisplayName: 'Fixture Member' }),
    ).toBeNull();
    expect(delegatedProvenance({ sourceLabel: 'Doc', memberDisplayName: '   ' })).toBeNull();
  });

  it('strips control whitespace and caps a hostile label', () => {
    const line = delegatedProvenance({
      sourceLabel: `  Doc\n\t${'x'.repeat(500)}  `,
      memberDisplayName: 'Member',
    });
    expect(line).toContain('Doc x');
    expect(line!.length).toBeLessThan(300);
    expect(line).not.toContain('\n');
  });

  it('keeps the post inside the size bound when appending', () => {
    const post = { text: 'a'.repeat(3_790), partIndex: 0, partCount: 1 };
    const withLine = withDelegatedProvenance(post, {
      sourceLabel: 'Doc',
      memberDisplayName: 'Member',
    });
    expect(Array.from(withLine.text).length).toBeLessThanOrEqual(3_800);
    expect(withLine.text).toContain("surfaced through Member's Microsoft access");
  });

  it('never carries a credential into the line', () => {
    const line = delegatedProvenance({ sourceLabel: 'Doc', memberDisplayName: 'Member' });
    expect(line).not.toMatch(/bearer|token|secret|refresh/i);
  });
});

describe('delegated access provenance', () => {
  it('names the source and the member without provider credentials', () => {
    expect(
      delegatedAccessProvenance({ sourceLabel: 'Drive / Q4 plan', memberDisplayName: 'Ada' }),
    ).toBe("Source: Drive / Q4 plan — surfaced through Ada's connected access.");
  });

  it('returns null when either label is empty', () => {
    expect(delegatedAccessProvenance({ sourceLabel: ' ', memberDisplayName: 'Ada' })).toBeNull();
    expect(delegatedAccessProvenance({ sourceLabel: 'Drive', memberDisplayName: '' })).toBeNull();
  });
});

describe('Teams membership notice formatting', () => {
  it('renders the control link as a markdown link, not a bare URL', () => {
    const text = noticeText('teams_join_required', {
      url: 'https://app.headways.test/join/teams/token-1',
    });
    expect(text).toContain('[Join Headways](https://app.headways.test/join/teams/token-1)');
    expect(text).not.toContain('\nhttps://');
  });

  it('keeps the thread pointer and confirmation link-free', () => {
    expect(noticeText('teams_check_dm')).toContain('direct message from Headways');
    expect(noticeText('teams_check_dm')).not.toContain('http');
    expect(noticeText('teams_check_dm')).not.toMatch(/install/i);
    expect(noticeText('teams_identity_linked')).toContain('connected to Teams');
    expect(noticeText('teams_identity_linked')).not.toContain('http');
  });
});

describe('slack mrkdwn conversion', () => {
  it('rewrites markdown emphasis, headings and links into Slack syntax', () => {
    const text = toSlackMrkdwn(
      '## Plan\n**Software** and *files*\nSee [the docs](https://app.test/d).',
    );
    expect(text).toContain('*Plan*');
    expect(text).toContain('*Software*');
    expect(text).toContain('_files_');
    expect(text).toContain('<https://app.test/d|the docs>');
    expect(text).not.toContain('**');
    expect(text).not.toContain('](');
  });

  it('turns hyphen lists into bullets and leaves code alone', () => {
    const text = toSlackMrkdwn('- one\n- two\n`**keep**`\n```\n**keep**\n```');
    expect(text).toContain('• one');
    expect(text).toContain('• two');
    expect(text).toContain('`**keep**`');
    expect(text).toContain('```\n**keep**\n```');
  });
});

describe('slack block layout', () => {
  it('turns headings and rules into header and divider blocks', () => {
    const blocks = toSlackBlocks('## Plan\n**Software** work.\n\n---\n\nNext up.');
    expect(blocks[0]).toMatchObject({ type: 'header', text: { type: 'plain_text', text: 'Plan' } });
    expect(blocks[1]).toMatchObject({ type: 'section' });
    expect(blocks[2]).toMatchObject({ type: 'divider' });
    expect(JSON.stringify(blocks[1])).toContain('*Software*');
  });

  it('splits an over-long section instead of exceeding the limit', () => {
    const blocks = toSlackBlocks('x'.repeat(7000));
    const sections = blocks.filter((block) => block.type === 'section');
    expect(sections.length).toBeGreaterThan(1);
    for (const section of sections) {
      const text = (section.text as { text: string }).text;
      expect(text.length).toBeLessThanOrEqual(2900);
    }
  });
});

describe('assistant answers', () => {
  it('posts the model response without an author prefix so headings stay headers', () => {
    const message = {
      author: { kind: 'assistant' as const },
      body: { text: '## Plan\nStep one.' },
    };
    expect(projectMessage(message)[0]!.text).toBe('## Plan\nStep one.');
  });

  it('keeps human labels so a mirrored web turn is not mistaken for the bot', () => {
    expect(
      projectMessage({
        author: { kind: 'human' as const, userId: 'u1', displayName: 'Kevin' },
        body: { text: 'hi' },
      })[0]!.text,
    ).toBe('Kevin: hi');
  });
});

describe('final answer projection', () => {
  const body = {
    text: "I'll read the index.\n\nThe knowledge base has 506 pages.",
    turnSegments: [
      { kind: 'text', text: "I'll read the index." },
      { kind: 'tool', name: 'kb_list', status: 'ok' },
      { kind: 'text', text: 'The knowledge base has 506 pages.' },
    ],
  };

  it('posts only the prose after the last tool call', () => {
    expect(projectMessage({ author: { kind: 'assistant' }, body })).toEqual([
      { text: 'The knowledge base has 506 pages.', partIndex: 0, partCount: 1 },
    ]);
  });

  it('sends nothing when the turn ends on a tool call with no answer', () => {
    const noAnswer = {
      text: "I'll read the index.",
      turnSegments: [
        { kind: 'text', text: "I'll read the index." },
        { kind: 'tool', name: 'kb_list', status: 'ok' },
      ],
    };
    expect(projectMessage({ author: { kind: 'assistant' }, body: noAnswer })).toEqual([]);
  });

  it('falls back to the full text for a legacy message with no segments', () => {
    expect(
      projectMessage({
        author: { kind: 'assistant' },
        body: { text: 'The answer is 42.' },
      }),
    ).toEqual([{ text: 'The answer is 42.', partIndex: 0, partCount: 1 }]);
  });
});

describe('slack table block', () => {
  it('turns a pipe table into a table block with a header row', () => {
    const blocks = toSlackBlocks(
      '## Usage\n\n| Plan | Seats |\n| --- | --- |\n| **Team** | 25 |\n| Pro | 100 |',
    );
    expect(blocks[0]).toMatchObject({ type: 'header' });
    const table = blocks.find((block) => block.type === 'table') as Record<string, unknown>;
    expect(table).toBeTruthy();
    const rows = table.rows as Array<Array<{ type: string; text: string }>>;
    expect(rows[0]!.map((cell) => cell.text)).toEqual(['Plan', 'Seats']);
    expect(rows[1]!.map((cell) => cell.text)).toEqual(['Team', '25']);
  });
});
