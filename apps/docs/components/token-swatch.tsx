'use client';

/**
 * Inline color chip. Prefer `token` (renders via var() so the chip tracks
 * the active theme); `color` remains for literal CSS color strings.
 */
export function TokenSwatch({
  color,
  token,
  label,
}: {
  color?: string;
  token?: string;
  label?: string;
}) {
  const background = token ? `var(${token})` : color;
  return (
    <span
      className="border-border mr-1.5 inline-block h-4 w-4 shrink-0 rounded-sm border align-middle"
      style={{ backgroundColor: background }}
      title={label || token || color}
    />
  );
}
