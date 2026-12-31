/**
 * Outward projection: turn a canonical thread message into the visible provider
 * post(s). Only human/assistant prose is projected. Tool output, system
 * payloads, credentials, setup state and provider responses never leave the
 * app through this path.
 */

import type { CanonicalMessage, FixedNoticeKind, RenderedPost } from './contracts.js';

export const MAX_POST_CHARS = 3800;
const NUL = String.fromCharCode(0);
const INLINE_PLACEHOLDER = new RegExp(`${NUL}I(\\d+)${NUL}`, 'g');
const FENCED_PLACEHOLDER = new RegExp(`${NUL}F(\\d+)${NUL}`, 'g');
export const MAX_PARTS = 8;

type TextBody = { text?: unknown; segments?: unknown; mentionsAgent?: unknown };

function bodyText(body: unknown): string {
  if (typeof body === 'string') return body;
  if (!body || typeof body !== 'object') return '';
  const typed = body as TextBody;
  return typeof typed.text === 'string' ? typed.text : '';
}

export function visibleText(body: unknown): string {
  return bodyText(body).trim();
}

type TurnSegment = { kind?: unknown; text?: unknown };

function turnSegments(body: unknown): TurnSegment[] {
  if (!body || typeof body !== 'object') return [];
  const segments = (body as { turnSegments?: unknown }).turnSegments;
  return Array.isArray(segments) ? (segments as TurnSegment[]) : [];
}

/**
 * An agent turn's `text` is the whole streamed narration, working notes
 * included. The outward answer is the prose after the last tool call; a message
 * with no segments (a legacy runner) projects its whole text.
 */
export function finalAnswerText(body: unknown): string {
  const segments = turnSegments(body);
  if (segments.length === 0) return visibleText(body);
  let lastTool = -1;
  for (let i = segments.length - 1; i >= 0; i--) {
    if (segments[i]?.kind === 'tool') {
      lastTool = i;
      break;
    }
  }
  return segments
    .slice(lastTool + 1)
    .filter(
      (segment): segment is { kind: 'text'; text: string } =>
        segment?.kind === 'text' && typeof segment.text === 'string',
    )
    .map((segment) => segment.text)
    .join('')
    .trim();
}

/**
 * Split on Unicode code points (never splitting a surrogate pair) so parts are
 * deterministic across retries and environments.
 */
export function splitText(text: string, limit = MAX_POST_CHARS, maxParts = MAX_PARTS): string[] {
  const chars = Array.from(text);
  if (chars.length <= limit) return [text];
  const parts: string[] = [];
  for (let i = 0; i < chars.length; i += limit) {
    parts.push(chars.slice(i, i + limit).join(''));
    if (parts.length === maxParts) break;
  }
  return parts;
}

/**
 * Project a canonical message into posts. Returns `[]` for non-prose bodies
 * (tool/system content) — an empty projection is dropped, never posted as text.
 */
export function projectMessage(message: CanonicalMessage): RenderedPost[] {
  const text =
    message.author.kind === 'assistant' ? finalAnswerText(message.body) : visibleText(message.body);
  if (!text) return [];
  // Both providers show the bot as author, so only a mirrored human turn needs a name.
  const labelled =
    message.author.kind === 'human'
      ? `${message.author.displayName?.trim() || 'Member'}: ${text}`
      : text;
  const parts = splitText(labelled);
  return parts.map((part, index) => ({
    text: part,
    partIndex: index,
    partCount: parts.length,
  }));
}

/**
 * Markdown the model writes does not render in Slack: mrkdwn wants *bold*,
 * _italic_, <url|label> links and its own bullets. Code spans are protected so
 * their contents are never rewritten.
 */
export function toSlackMrkdwn(input: string): string {
  const fenced: string[] = [];
  let text = input.replace(/```[\s\S]*?```/g, (match) => {
    fenced.push(match);
    return `\u0000F${fenced.length - 1}\u0000`;
  });
  const inline: string[] = [];
  text = text.replace(/`[^`\n]+`/g, (match) => {
    inline.push(match);
    return `\u0000I${inline.length - 1}\u0000`;
  });

  text = text
    .replace(/^\s{0,3}---\s*$/gm, '———')
    // Italic runs before bold: after a bold rewrite the single-star form would
    // otherwise look like italics and demote it.
    .replace(/(^|[^*])\*(?!\s)([^*\n]+?)\*(?!\*)/g, '$1_$2_')
    .replace(/\*\*(.+?)\*\*/g, '*$1*')
    .replace(/__(.+?)__/g, '*$1*')
    .replace(/^\s{0,3}#{1,6}\s+(.+)$/gm, '*$1*')
    .replace(/~~(.+?)~~/g, '~$1~')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<$2|$1>')
    .replace(/^\s*[-*+]\s+/gm, '• ');

  text = text
    .replace(INLINE_PLACEHOLDER, (_m, i: string) => inline[Number(i)] ?? '')
    .replace(FENCED_PLACEHOLDER, (_m, i: string) => fenced[Number(i)] ?? '');
  return text;
}

export type SlackBlock = Record<string, unknown>;

const SLACK_SECTION_MAX = 2900;
const SLACK_BLOCK_MAX = 45;

function sectionChunks(text: string): string[] {
  if (text.length <= SLACK_SECTION_MAX) return [text];
  const out: string[] = [];
  let current = '';
  const flush = () => {
    if (current) {
      out.push(current);
      current = '';
    }
  };
  for (const line of text.split('\n')) {
    let rest = line;
    // A single unbroken line still has to respect the section limit.
    while (rest.length > SLACK_SECTION_MAX) {
      flush();
      out.push(rest.slice(0, SLACK_SECTION_MAX));
      rest = rest.slice(SLACK_SECTION_MAX);
    }
    if (current.length + rest.length + 1 > SLACK_SECTION_MAX) {
      flush();
      current = rest;
    } else {
      current = current ? `${current}\n${rest}` : rest;
    }
  }
  flush();
  return out;
}

/**
 * Layout the answer for Slack: headings become header blocks, rules become
 * dividers and everything else a section. `text` stays on the message as the
 * notification-and-search fallback, so a client without blocks still reads it.
 */
export function toSlackBlocks(markdown: string): SlackBlock[] {
  const blocks: SlackBlock[] = [];
  const push = (block: SlackBlock) => {
    if (blocks.length < SLACK_BLOCK_MAX) blocks.push(block);
  };
  const pushSections = (value: string) => {
    for (const chunk of sectionChunks(toSlackMrkdwn(value))) {
      push({ type: 'section', text: { type: 'mrkdwn', text: chunk } });
    }
  };

  for (const raw of markdown.split(/\n{2,}/)) {
    const text = raw.trim();
    if (!text) continue;
    if (/^-{3,}$/.test(text)) {
      push({ type: 'divider' });
      continue;
    }
    const table = toTableBlock(text);
    if (table) {
      push(table);
      continue;
    }
    const lines = text.split('\n');
    const heading = /^#{1,6}\s+(.*)$/.exec(lines[0] ?? '');
    if (heading) {
      const label = heading[1]!.replace(/[*_`]/g, '').trim().slice(0, 150);
      if (label) push({ type: 'header', text: { type: 'plain_text', text: label, emoji: true } });
      const rest = lines.slice(1).join('\n').trim();
      if (rest) pushSections(rest);
      continue;
    }
    pushSections(text);
  }
  return blocks;
}

const TABLE_ROW_MAX = 100;
const TABLE_CELL_MAX = 20;
const TABLE_CHAR_MAX = 10_000;

function tableCells(line: string): string[] {
  return line
    .replace(/^\s*\|/, '')
    .replace(/\|\s*$/, '')
    .split('|')
    .map((cell) => cell.replace(/\*\*|__|`/g, '').trim())
    .slice(0, TABLE_CELL_MAX);
}

/**
 * A GFM pipe table becomes a real Slack table block; raw_text cells keep the
 * payload small and avoid embedding arbitrary rich structures.
 */
function toTableBlock(chunk: string): SlackBlock | null {
  const lines = chunk.split('\n').filter((line) => line.trim().length > 0);
  if (lines.length < 2) return null;
  if (!lines.every((line) => line.trim().startsWith('|'))) return null;
  if (!/^\|?[\s:-]+(\|[\s:-]+)*\|?$/.test(lines[1]!.trim())) return null;

  const rows = [tableCells(lines[0]!), ...lines.slice(2).map(tableCells)].slice(0, TABLE_ROW_MAX);
  const width = Math.max(...rows.map((row) => row.length));
  if (width === 0) return null;
  const padded = rows.map((row) => [...row, ...Array(width - row.length).fill('')]);
  const chars = padded.reduce((sum, row) => sum + row.join('').length, 0);
  if (chars > TABLE_CHAR_MAX) return null;

  return {
    type: 'table',
    column_settings: Array.from({ length: width }, () => ({ is_wrapped: true })),
    rows: padded.map((row) => row.map((text) => ({ type: 'raw_text', text }))),
  };
}

/** A fixed notice may only use pre-approved, content-free copy. */
export function noticeText(notice: FixedNoticeKind, options: { url?: string } = {}): string {
  const url = options.url?.trim() || null;
  // Slack renders <url|label> as a clickable link; a bare URL is left as text.
  const link = (label: string) => (url ? ` <${url}|${label}>` : '');
  const linkTo = (label: string) => (url ? ` [${label}](${url})` : '');
  switch (notice) {
    case 'slack_unbound_channel':
      return "I'm not connected to a Headways workstream in this channel yet. An admin can bind this channel under Settings → Messaging.";
    case 'slack_empty_mention':
      return 'Mention @Headways with a question and I will take a look.';
    case 'slack_link_required':
      return `Your Slack account is not connected to Headways yet. Sign in and connect it here, then mention me again.${link('Connect your account')}`;
    case 'slack_link_expired':
      return `Your Headways link has expired. Sign in and re-link your Slack account, then mention me again.${link('Re-link your Slack account')}`;
    case 'slack_join_required':
      return `To use Headways, verify your email address and connect your account, then mention me again.${link('Connect your account')}`;
    case 'slack_invite_required':
      return `Headways access for this organization may require an invitation. Sign in or request access here, then mention me again.${link('Sign in or request access')}`;
    case 'slack_check_dm':
      return 'Check your direct messages from Headways to connect your Slack account, then mention me again.';
    case 'slack_private_required':
      return "I couldn't open a private conversation with you. Make sure Headways can message you in Slack, then mention me again.";
    // Names neither the workstream nor the sender's would-be colleagues: the
    // refusal itself must not disclose what the channel is attached to.
    case 'slack_workstream_access_required':
    case 'teams_workstream_access_required':
      return "You don't have access to this workstream. Ask its owner to add you, then mention me again.";
    case 'teams_empty_mention':
      return 'Mention me with a question and I will take a look.';
    case 'teams_join_required':
      return `To use Headways, verify your email address and connect your account, then mention me again.${linkTo('Join Headways')}`;
    case 'teams_link_required':
      return `Your Teams account is not connected to Headways yet. Sign in and connect it, then mention me again.${linkTo('Connect your Teams account')}`;
    case 'teams_link_expired':
      return `Your Headways link has expired. Sign in and re-link your Teams account, then mention me again.${linkTo('Re-link your Teams account')}`;
    case 'teams_invite_required':
      return `Headways access for this organization may require an invitation. Sign in or request access, then mention me again.${linkTo('Sign in or request access')}`;
    case 'teams_check_dm':
      return "Your Headways account isn't set up for Teams yet. Check for a direct message from Headways and complete sign-up or linking.";
    case 'teams_identity_linked':
      return 'Your Headways account is connected to Teams. Mention me again with a question.';
    case 'web_approval_handoff':
      return 'This needs approval in Headways. Open the conversation on the web to review it.';
  }
}

/** Labels only: a source name and a display name, never a token or a URL. */
function safeLabel(value: string): string {
  return value.replace(/\s+/g, ' ').trim().slice(0, 120);
}

/**
 * Provenance for an answer surfaced through a member's own Microsoft grant
 * Returns null when either label is unusable, so a caller cannot
 * quietly publish an unattributed delegated answer.
 */
export function delegatedProvenance(input: {
  sourceLabel: string;
  memberDisplayName: string;
}): string | null {
  const source = safeLabel(input.sourceLabel);
  const member = safeLabel(input.memberDisplayName);
  if (!source || !member) return null;
  return `Source: ${source} — surfaced through ${member}'s Microsoft access.`;
}

/** Append the provenance line inside the post size bound. */
export function withDelegatedProvenance(
  post: RenderedPost,
  input: { sourceLabel: string; memberDisplayName: string },
): RenderedPost {
  const line = delegatedProvenance(input);
  if (!line) return post;
  const suffix = `\n\n${line}`;
  const base = Array.from(post.text)
    .slice(0, MAX_POST_CHARS - suffix.length)
    .join('');
  return { ...post, text: `${base}${suffix}` };
}

/**
 * Provenance for an answer surfaced through any source the member connected
 * themselves. Provider-neutral: the line names the source and the
 * member, never a token or a provider credential.
 */
export function delegatedAccessProvenance(input: {
  sourceLabel: string;
  memberDisplayName: string;
}): string | null {
  const source = safeLabel(input.sourceLabel);
  const member = safeLabel(input.memberDisplayName);
  if (!source || !member) return null;
  return `Source: ${source} — surfaced through ${member}'s connected access.`;
}
