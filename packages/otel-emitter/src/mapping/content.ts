export type ContentInclusion = 'METADATA_ONLY' | 'FULL_CONTENT';

export function applyContentInclusion<T extends Record<string, unknown>>(
  payload: T,
  contentInclusion: ContentInclusion,
): T {
  if (contentInclusion === 'FULL_CONTENT') return payload;

  const contentKeys = new Set(['content', 'messageText', 'toolInput', 'toolOutput', 'input', 'output']);
  const scrub = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(scrub);
    if (!value || typeof value !== 'object') return value;
    return Object.fromEntries(
      Object.entries(value).filter(([key]) => !contentKeys.has(key)).map(([key, child]) => [key, scrub(child)]),
    );
  };
  return scrub(payload) as T;
}
