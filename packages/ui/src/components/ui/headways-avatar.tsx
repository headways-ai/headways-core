import * as React from 'react';

import { cn } from '../../utils';

/**
 * Branded avatar for the Headways agent: black logomark on the primary
 * background. Used everywhere the agent appears where a person would get an
 * Avatar (mention chips, agent turns, People rows) so the agent reads as a
 * first-class participant, not initials.
 */

// Logomark paths from headways-logomark__*.svg (512 viewBox), fill inherited
// so the mark takes the wrapper's color.
const MARK_PATHS = [
  'M323.92 224.436C335.825 226.229 364.647 231.522 376.164 234.96C376.25 247.113 376.165 283.643 376.164 284.055C428.559 298.085 463.519 309.898 512 336.658V512.001C450.029 511.566 324.672 511.998 323.92 512.001L323.93 376.49C341.339 378.749 365.709 384.007 376.164 387.007V462.905C403.777 463.255 459.755 462.905 459.755 462.905C459.756 462.757 459.77 394.99 459.752 364.713C434.534 351.258 402.286 341.918 376.164 336.658V336.672C344.851 329.663 344.826 329.66 323.92 326.155V326.138C275.533 318.923 236.168 319.427 188.084 326.138C188.084 326.138 188.08 326.145 188.08 326.155C167.178 329.659 167.151 329.663 135.839 336.672V336.658C109.718 341.918 77.4667 351.258 52.248 364.713C52.2298 394.996 52.2479 462.78 52.248 462.905C52.7502 462.908 108.352 463.254 135.839 462.905V387.007C146.279 384.011 170.592 378.764 187.995 376.501C187.926 422.013 187.871 485.764 188.084 512.001H0.00341797V336.658C18.0333 328.003 33.4607 318.992 52.4997 310.727C83.0348 297.469 104.245 292.719 135.839 284.055C135.912 267.416 136.055 251.599 135.839 234.96C145.218 232.145 169.501 227.54 183.023 225.261L188.084 224.439V273.535C215.99 270.148 226.398 268.275 257.743 268.275C285.606 268.275 316.954 273.535 323.92 273.535V224.436Z',
  'M0.493826 0C61.5331 1.19767 125.616 -0.0642379 187.081 0.171233C188.458 39.7488 187.218 88.9026 187.115 128.945C234.305 122.122 278.467 124.487 325.536 128.229C324.304 87.4356 324.798 41.0837 325.182 0.0821918L511.545 0.0719178L511.997 248.041C460.859 220.874 431.787 205.497 375.498 189.729C363.979 186.292 337.415 181.269 325.512 179.476C274.511 172.535 237.344 173.002 187.064 179.949C175.717 181.7 147.03 187.325 136.316 190.541C106.637 198.593 77.7972 209.506 50.2044 223.123C33.6045 231.316 16.6396 241.35 0.0380463 249.079C0.628391 241.851 0.291482 229.838 0.289745 222.325L0.279541 173.568C0.264781 116.235 -0.464716 57.2145 0.493826 0ZM52.2384 168.346C95.7754 149.058 96.0409 149.057 135.83 140.291V49.113H52.2384V168.346ZM376.155 140.291C415.943 149.057 416.21 149.059 459.746 168.346V49.113H376.155V140.291Z',
] as const;

/** The bare logomark, filling its box with the current text color. */
export function HeadwaysMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 512 512" aria-hidden="true" className={className} fill="currentColor">
      {MARK_PATHS.map((d, i) => (
        <path key={i} d={d} fillRule={i === 1 ? 'evenodd' : undefined} />
      ))}
    </svg>
  );
}

/** Circular agent avatar: black mark on the primary background. Size it like
 *  an Avatar via className (defaults to the 16px chip spec). */
export function HeadwaysAvatar({ className }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'bg-primary inline-flex size-4 shrink-0 items-center justify-center rounded-full text-black',
        className,
      )}
    >
      <HeadwaysMark className="size-[62%]" />
    </span>
  );
}

/** Static-HTML twin of {@link HeadwaysAvatar} for string-built chip markup
 *  (rich-composer chips are serialized HTML, not React). Same 16px spec as
 *  chipAvatarHtml. */
export function headwaysAvatarHtml(): string {
  const box =
    'display:inline-flex;align-items:center;justify-content:center;width:1rem;height:1rem;border-radius:9999px;overflow:hidden;flex:none';
  const paths = MARK_PATHS.map(
    (d, i) => `<path d="${d}"${i === 1 ? ' fill-rule="evenodd"' : ''}/>`,
  ).join('');
  return `<span aria-hidden="true" class="bg-primary text-black" style="${box}"><svg viewBox="0 0 512 512" fill="currentColor" style="width:62%;height:62%">${paths}</svg></span>`;
}
