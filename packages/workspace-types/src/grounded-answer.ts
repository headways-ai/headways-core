/** Pure Vertex-grounded-answer rendering shared by the API dispatcher and the
 *  runner. No ADC, network or pricing logic lives here. */

export type GroundedChunk = { web?: { uri?: string; title?: string } };
export type GroundedSupport = {
  segment?: { startIndex?: number; endIndex?: number; text?: string };
  groundingChunkIndices?: number[];
};
export type GroundedCandidate = {
  content?: { parts?: Array<{ text?: string }> };
  groundingMetadata?: {
    groundingChunks?: GroundedChunk[];
    groundingSupports?: GroundedSupport[];
    webSearchQueries?: string[];
  };
};
export type VertexGroundedResponse = {
  candidates?: GroundedCandidate[];
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    cachedContentTokenCount?: number;
    totalTokenCount?: number;
  };
};

function hostOf(uri: string): string {
  try {
    return new URL(uri).hostname;
  } catch {
    return uri;
  }
}

// Vertex chunk titles are attacker-controllable page titles; strip characters
// that would break out of a markdown [label](uri) link.
function safeLabel(text: string): string {
  return text.replace(/[[\]()]/g, ' ').trim();
}

/**
 * Render the grounded answer with inline citation markers and a Sources list.
 * Citation offsets are UTF-8 byte indices, so markers are spliced bottom-up.
 */
export function renderGroundedAnswer(candidate: GroundedCandidate): string {
  const answer = (candidate.content?.parts ?? [])
    .map((part) => part.text ?? '')
    .join('')
    .trim();
  if (!answer) return 'No answer was returned.';

  const chunks = candidate.groundingMetadata?.groundingChunks ?? [];
  const supports = candidate.groundingMetadata?.groundingSupports ?? [];

  const sources: Array<{ uri: string; title: string }> = [];
  const numberFor = new Map<number, number>();
  chunks.forEach((chunk, index) => {
    const uri = chunk.web?.uri ?? '';
    if (!uri) return;
    numberFor.set(index, sources.length + 1);
    sources.push({ uri, title: chunk.web?.title ?? '' });
  });

  const byPosition = new Map<number, Set<number>>();
  for (const support of supports) {
    const end = support.segment?.endIndex;
    if (typeof end !== 'number') continue;
    const numbers: number[] = [];
    for (const index of support.groundingChunkIndices ?? []) {
      const number = numberFor.get(index);
      if (number) numbers.push(number);
    }
    if (!numbers.length) continue;
    const set = byPosition.get(end) ?? new Set<number>();
    for (const number of numbers) set.add(number);
    byPosition.set(end, set);
  }

  let buffer = Buffer.from(answer, 'utf8');
  for (const position of [...byPosition.keys()].sort((a, b) => b - a)) {
    const numbers = [...byPosition.get(position)!].sort((a, b) => a - b);
    const marker = Buffer.from(`[${numbers.join(',')}]`, 'utf8');
    const at = Math.max(0, Math.min(position, buffer.length));
    buffer = Buffer.concat([buffer.subarray(0, at), marker, buffer.subarray(at)]);
  }
  const cited = buffer.toString('utf8');

  if (!sources.length) return cited;
  const list = sources
    .map(
      (source, index) =>
        `${index + 1}. [${safeLabel(source.title) || hostOf(source.uri)}](${source.uri})`,
    )
    .join('\n');
  return `${cited}\n\n---\n**Sources**\n${list}`;
}

export type GroundedUsage = {
  inputTokens: number | null;
  cacheReadTokens: number | null;
  cacheWriteTokens: number | null;
  outputTokens: number | null;
};

export type ParsedGroundedAnswer = {
  text: string;
  usageReported: boolean;
  usage: GroundedUsage | null;
};

/**
 * Turn a parsed Vertex response into rendered text plus normalized usage.
 * Missing prompt/candidate counts stay null; they are never invented as zero.
 */
export function parseGroundedVertexResponse(json: VertexGroundedResponse): ParsedGroundedAnswer {
  const candidate = json.candidates?.[0];
  if (!candidate) throw new Error('Vertex returned no candidates');
  const metadata = json.usageMetadata;
  const usageReported = metadata != null;
  return {
    text: renderGroundedAnswer(candidate),
    usageReported,
    usage: usageReported
      ? {
          inputTokens:
            typeof metadata?.promptTokenCount === 'number'
              ? Math.max(0, metadata.promptTokenCount - (metadata.cachedContentTokenCount ?? 0))
              : null,
          cacheReadTokens:
            typeof metadata?.cachedContentTokenCount === 'number'
              ? metadata.cachedContentTokenCount
              : null,
          cacheWriteTokens: 0,
          outputTokens:
            typeof metadata?.candidatesTokenCount === 'number'
              ? metadata.candidatesTokenCount
              : null,
        }
      : null,
  };
}
