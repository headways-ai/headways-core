/** One height per rung, shared by every control: controls must never set a height class directly. */
export const CONTROL_SIZES = ['xs', 'sm', 'md', 'lg', 'xl', '2xl'] as const;

export type ControlSize = (typeof CONTROL_SIZES)[number];

export const CONTROL_HEIGHT_PX: Record<ControlSize, number> = {
  xs: 24,
  sm: 28,
  md: 32,
  lg: 36,
  xl: 40,
  '2xl': 48,
};

export const controlHeight: Record<ControlSize, string> = {
  xs: 'h-6',
  sm: 'h-7',
  md: 'h-8',
  lg: 'h-9',
  xl: 'h-10',
  '2xl': 'h-12',
};

export const controlSquare: Record<ControlSize, string> = {
  xs: 'size-6',
  sm: 'size-7',
  md: 'size-8',
  lg: 'size-9',
  xl: 'size-10',
  '2xl': 'size-12',
};

export const controlText: Record<ControlSize, string> = {
  xs: 'text-xs',
  sm: 'text-xs',
  md: 'text-xs',
  lg: 'text-sm',
  xl: 'text-sm',
  '2xl': 'text-base',
};

/** From `lg` up, typable controls stay 16px on mobile so iOS Safari doesn't zoom on focus. */
export const controlInputText: Record<ControlSize, string> = {
  xs: 'text-xs',
  sm: 'text-xs',
  md: 'text-xs',
  lg: 'text-base md:text-sm',
  xl: 'text-base md:text-sm',
  '2xl': 'text-base',
};

/** Left padding per rung; the right side is per-component (chevron reserve, gap). */
export const controlPaddingLeft: Record<ControlSize, string> = {
  xs: 'pl-2',
  sm: 'pl-2.5',
  md: 'pl-2.5',
  lg: 'pl-3',
  xl: 'pl-3',
  '2xl': 'pl-4',
};

/** The default rung. Bare `<Button>` / `<Input>` land here. */
export const DEFAULT_CONTROL_SIZE: ControlSize = 'lg';

/** 44px minimum hit area on mobile, released to the rung height at a breakpoint. */
export type TouchTarget = boolean | 'sm' | 'md';

const TOUCH_TARGET_BY_BREAKPOINT = {
  sm: 'min-h-11 min-w-11 sm:min-h-0 sm:min-w-0',
  md: 'min-h-11 min-w-11 md:min-h-0 md:min-w-0',
} as const;

export function touchTargetClasses(touchTarget: TouchTarget): string | false {
  if (!touchTarget) return false;
  return TOUCH_TARGET_BY_BREAKPOINT[touchTarget === true ? 'sm' : touchTarget];
}
