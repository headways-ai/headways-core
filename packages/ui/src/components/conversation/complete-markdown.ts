// Streaming preprocessor: given a partial (cumulative) markdown buffer, return a
// version whose open tokens are closed so react-markdown renders it readably
// instead of leaking raw syntax until the closing delimiter streams in. Pure and
// deterministic, so it is SSR-safe (same output on server and client).

const FENCE_RE = /^\s*(`{3,}|~{3,})/;
const TABLE_SEPARATOR_RE = /^\s*\|?(\s*:?-+:?\s*\|)+\s*:?-+:?\s*\|?\s*$/;

function isTableRow(line: string): boolean {
  // A lone pipe in prose ("the | symbol", "foo | bar") is not a table. Require a
  // leading/trailing pipe or >=2 pipes before treating a line as a table row.
  const trimmed = line.trim();
  if (trimmed.startsWith('|') || trimmed.endsWith('|')) return true;
  return trimmed.split('|').length - 1 >= 2;
}

// Close an unterminated fenced code block. Anything after an opening fence is
// literal, so this runs first and the rest of the helpers can ignore fenced text.
function completeFence(source: string): string {
  const lines = source.split('\n');
  let openMarker: string | null = null;
  for (const line of lines) {
    const match = FENCE_RE.exec(line);
    const delim = match?.[1]?.[0];
    if (!delim) continue;
    const marker = delim.repeat(3);
    if (openMarker === null) openMarker = marker;
    else if (line.trim().startsWith(openMarker)) openMarker = null;
  }
  if (openMarker === null) return source;
  const prefix = source.endsWith('\n') ? source : source + '\n';
  return prefix + openMarker;
}

// If the buffer ends in a table whose separator row hasn't arrived yet, synthesize
// one so GFM renders a table instead of a pipe-laden paragraph.
function completeTable(source: string): string {
  const trailingNewline = source.endsWith('\n');
  const lines = source.split('\n');
  if (trailingNewline) lines.pop();

  let start = lines.length;
  while (start > 0) {
    const prev = lines[start - 1];
    if (prev === undefined || !isTableRow(prev) || prev.trim() === '') break;
    start--;
  }
  const block = lines.slice(start);
  const header = block[0];
  if (header === undefined) return source;
  // Earlier rows are already complete; only the streaming tail needs help.
  if (block.length >= 2 && block[1] !== undefined && TABLE_SEPARATOR_RE.test(block[1])) {
    return source;
  }

  const columns = header
    .split('|')
    .map((c) => c.trim())
    .filter((c, i, arr) => !(c === '' && (i === 0 || i === arr.length - 1))).length;
  if (columns === 0) return source;
  const separator = '| ' + Array(columns).fill('---').join(' | ') + ' |';

  if (block.length === 1) lines.splice(start + 1, 0, separator);
  else lines[start + 1] = separator;

  return lines.join('\n') + (trailingNewline ? '\n' : '');
}

// True if `ch` exists and is not whitespace. A delimiter can *open* emphasis
// only when the char after it flanks (left-flanking); it can *close* only when
// the char before it flanks (right-flanking).
function isFlank(ch: string | undefined): boolean {
  return ch !== undefined && !/\s/.test(ch);
}

// True if the stream left an emphasis run open. Walks delimiters in order,
// toggling on opener/closer flanking so a space-padded literal ("2 * 3 = 6", a
// lone shell backtick) is never mistaken for an unterminated mark.
function hasOpenEmphasis(source: string, token: string): boolean {
  let open = false;
  let i = 0;
  while ((i = source.indexOf(token, i)) !== -1) {
    const canOpen = isFlank(source[i + token.length]);
    const canClose = isFlank(source[i - 1]);
    if (!open && canOpen) open = true;
    else if (open && canClose) open = false;
    i += token.length;
  }
  return open;
}

// Strip fenced + inline code so emphasis counting ignores literal delimiters.
function stripCode(source: string): string {
  return source.replace(/```[\s\S]*?```|`[^`]*`/g, '');
}

// Balance the common unclosed inline marks. Order matters: multi-char tokens
// (**, ~~) before the single-char italic markers so their characters aren't
// miscounted.
function balanceInline(source: string): string {
  let out = source;
  if (hasOpenEmphasis(stripCode(out), '`')) out += '`';

  if (hasOpenEmphasis(stripCode(out), '**')) out += '**';
  if (hasOpenEmphasis(stripCode(out).replace(/\*\*/g, ''), '*')) out += '*';

  if (hasOpenEmphasis(stripCode(out), '~~')) out += '~~';
  return out;
}

export function completeMarkdown(source: string): string {
  if (!source) return source;
  let out = completeFence(source);
  out = completeTable(out);
  out = balanceInline(out);
  return out;
}
