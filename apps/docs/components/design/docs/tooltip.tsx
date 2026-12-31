import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@repo/ui/tooltip';
import { Button } from '@repo/ui/button';
import { IconSettings } from '../demos';
import type { ComponentDoc } from '../types';

export const doc: ComponentDoc = {
  slug: 'tooltip',
  name: 'Tooltip',
  lead: 'Short hover/focus hint for icon buttons and truncated content, built on the Radix Tooltip primitive. Never put essential content in a tooltip.',
  importStatement: `import {
  Tooltip,
  TooltipTrigger,
  TooltipContent,
  TooltipProvider,
} from '@repo/ui/tooltip';`,
  examples: [
    {
      id: 'default',
      title: 'Default',
      code: `<TooltipProvider>
  <Tooltip>
    <TooltipTrigger asChild>
      <Button variant="outline">Hover me</Button>
    </TooltipTrigger>
    <TooltipContent>Add to library</TooltipContent>
  </Tooltip>
</TooltipProvider>`,
      render: (
        <TooltipProvider>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button variant="outline">Hover me</Button>
            </TooltipTrigger>
            <TooltipContent>Add to library</TooltipContent>
          </Tooltip>
        </TooltipProvider>
      ),
    },
    {
      id: 'icon-button',
      title: 'Icon button',
      whenToUse: 'The canonical use: name an icon-only control. Keep the aria-label too.',
      code: `<Tooltip>
  <TooltipTrigger asChild>
    <Button variant="ghost" size="icon" aria-label="Settings">
      <SettingsIcon />
    </Button>
  </TooltipTrigger>
  <TooltipContent>Settings</TooltipContent>
</Tooltip>`,
      render: (
        <TooltipProvider>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button variant="ghost" size="icon" aria-label="Settings">
                <IconSettings />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Settings</TooltipContent>
          </Tooltip>
        </TooltipProvider>
      ),
    },
    {
      id: 'sides',
      title: 'Placement',
      code: `<TooltipContent side="top">Top</TooltipContent>
<TooltipContent side="right">Right</TooltipContent>
<TooltipContent side="bottom">Bottom</TooltipContent>
<TooltipContent side="left">Left</TooltipContent>`,
      render: (
        <TooltipProvider>
          <div className="flex flex-wrap items-center gap-3">
            {(['top', 'right', 'bottom', 'left'] as const).map((side) => (
              <Tooltip key={side}>
                <TooltipTrigger asChild>
                  <Button variant="outline" size="sm">
                    {side}
                  </Button>
                </TooltipTrigger>
                <TooltipContent side={side}>Tooltip on {side}</TooltipContent>
              </Tooltip>
            ))}
          </div>
        </TooltipProvider>
      ),
    },
  ],
  props: [
    {
      component: 'TooltipProvider',
      props: [
        {
          prop: 'delayDuration',
          type: 'number',
          default: '700',
          description: 'Hover delay in ms, shared by all child tooltips.',
        },
      ],
    },
    {
      component: 'TooltipContent',
      props: [
        {
          prop: 'side',
          type: "'top' | 'right' | 'bottom' | 'left'",
          default: "'top'",
        },
        { prop: 'sideOffset', type: 'number', default: '0' },
      ],
    },
  ],
  accessibility: [
    'Opens on hover and keyboard focus; Escape dismisses.',
    'Tooltips do not receive focus; keep the trigger labeled (aria-label) for screen readers.',
  ],
};
