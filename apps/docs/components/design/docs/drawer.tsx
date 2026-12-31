import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
  DrawerTrigger,
} from '@repo/ui/drawer';
import { Button } from '@repo/ui/button';
import { NavDrawerDemo } from '../demos';
import type { ComponentDoc } from '../types';

export const doc: ComponentDoc = {
  slug: 'drawer',
  name: 'Drawer',
  lead: 'Panel that slides in from a screen edge for secondary tasks and detail views, built on the Radix Dialog primitive. Use the NavDrawer preset for a left panel that docks beside the app sidebar.',
  importStatement: `import {
  Drawer,
  NavDrawer,
  DrawerTrigger,
  DrawerContent,
  DrawerHeader,
  DrawerTitle,
  DrawerDescription,
  DrawerFooter,
  DrawerClose,
} from '@repo/ui/drawer';`,
  examples: [
    {
      id: 'default',
      title: 'Default (right)',
      code: `<Drawer>
  <DrawerTrigger asChild>
    <Button variant="outline">Open details</Button>
  </DrawerTrigger>
  <DrawerContent>
    <DrawerHeader>
      <DrawerTitle>Document details</DrawerTitle>
      <DrawerDescription>Metadata and sharing options.</DrawerDescription>
    </DrawerHeader>
  </DrawerContent>
</Drawer>`,
      render: (
        <Drawer>
          <DrawerTrigger asChild>
            <Button variant="outline">Open details</Button>
          </DrawerTrigger>
          <DrawerContent>
            <DrawerHeader>
              <DrawerTitle>Document details</DrawerTitle>
              <DrawerDescription>Metadata and sharing options.</DrawerDescription>
            </DrawerHeader>
          </DrawerContent>
        </Drawer>
      ),
    },
    {
      id: 'sides',
      title: 'Sides',
      whenToUse:
        'right for detail panels, left for navigation, bottom for mobile-friendly pickers, top for banners.',
      code: `<DrawerContent side="left">...</DrawerContent>
<DrawerContent side="bottom">...</DrawerContent>`,
      render: (
        <div className="flex flex-wrap items-center gap-3">
          {(['top', 'right', 'bottom', 'left'] as const).map((side) => (
            <Drawer key={side}>
              <DrawerTrigger asChild>
                <Button variant="outline" size="sm">
                  {side}
                </Button>
              </DrawerTrigger>
              <DrawerContent side={side}>
                <DrawerHeader>
                  <DrawerTitle>From the {side}</DrawerTitle>
                  <DrawerDescription>This drawer slides in from the {side}.</DrawerDescription>
                </DrawerHeader>
              </DrawerContent>
            </Drawer>
          ))}
        </div>
      ),
    },
    {
      id: 'nav-aware',
      title: 'Nav-aware (NavDrawer)',
      whenToUse:
        'For a left panel docked beside the app sidebar (e.g. notifications). It offsets by the sidebar width, stays non-modal so the nav and app remain clickable, tucks one layer below the pinned sidebar so it slides out from behind it, and supplies its own offset scrim.',
      code: `import { NavDrawer, DrawerHeader, DrawerTitle } from '@repo/ui/drawer';

const [open, setOpen] = useState(false);

<NavDrawer open={open} onOpenChange={setOpen} offset="16rem">
  <DrawerHeader>
    <DrawerTitle>Notifications</DrawerTitle>
  </DrawerHeader>
  {/* panel body */}
</NavDrawer>`,
      render: <NavDrawerDemo />,
    },
  ],
  sizes: {
    columns: ['Side', 'Dimension'],
    rows: [
      ['left / right', '75% width, max 384px (sm:max-w-sm)'],
      ['top / bottom', 'auto height'],
    ],
  },
  props: [
    {
      component: 'Drawer',
      props: [
        { prop: 'open', type: 'boolean', description: 'Controlled open state.' },
        { prop: 'defaultOpen', type: 'boolean', default: 'false' },
        { prop: 'onOpenChange', type: '(open: boolean) => void' },
      ],
    },
    {
      component: 'DrawerContent',
      props: [
        {
          prop: 'side',
          type: "'top' | 'right' | 'bottom' | 'left'",
          default: "'right'",
        },
        {
          prop: 'inset',
          type: 'string',
          description:
            'Dock the panel this far from its edge (e.g. a sidebar width) and tuck it below pinned chrome instead of sitting flush. Suppresses the overlay — use via NavDrawer.',
        },
      ],
    },
    {
      component: 'NavDrawer',
      props: [
        { prop: 'open', type: 'boolean', description: 'Controlled open state. Required.' },
        { prop: 'onOpenChange', type: '(open: boolean) => void', description: 'Required.' },
        {
          prop: 'offset',
          type: 'string',
          default: "'16rem'",
          description: 'Sidebar width the panel docks beside.',
        },
        { prop: 'side', type: "'left' | 'right'", default: "'left'" },
      ],
    },
  ],
  accessibility: [
    'Focus is trapped while open; Escape and the overlay close it.',
    'Always include DrawerTitle so the panel is announced with a name.',
  ],
};
