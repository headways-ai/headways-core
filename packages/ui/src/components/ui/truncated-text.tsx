import * as React from 'react';

import { cn } from '../../utils';
import { Tooltip, TooltipContent, TooltipTrigger } from './tooltip';

/**
 * TruncatedText — single-line text that reveals its full value on hover.
 * Always shows a tooltip (no clipping measurement), so `tooltip` can carry a
 * fuller path than the visible label. Pass `text` for the label and `tooltip`
 * (defaults to `text`) for what the tooltip shows.
 */
function TruncatedText({
  text,
  tooltip = text,
  className,
  side = 'right',
  ...props
}: Omit<React.ComponentProps<'span'>, 'children' | 'title'> & {
  text: string;
  tooltip?: string;
  side?: React.ComponentProps<typeof TooltipContent>['side'];
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className={cn('min-w-0 truncate', className)} {...props}>
          {text}
        </span>
      </TooltipTrigger>
      <TooltipContent side={side} sideOffset={6} className="max-w-xs break-all">
        {tooltip}
      </TooltipContent>
    </Tooltip>
  );
}

export { TruncatedText };
