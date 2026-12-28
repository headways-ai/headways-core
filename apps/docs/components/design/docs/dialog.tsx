import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@repo/ui/dialog';
import { Button } from '@repo/ui/button';
import { Input } from '@repo/ui/input';
import { Label } from '@repo/ui/label';
import type { ComponentDoc } from '../types';

export const doc: ComponentDoc = {
  slug: 'dialog',
  name: 'Dialog',
  lead: 'Modal window for focused tasks that block the page, built on the Radix Dialog primitive. For yes/no questions use ConfirmDialog; for side panels use Drawer.',
  importStatement: `import {
  Dialog,
  DialogTrigger,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
  DialogClose,
} from '@repo/ui/dialog';`,
  examples: [
    {
      id: 'default',
      title: 'Default',
      code: `<Dialog>
  <DialogTrigger asChild>
    <Button variant="outline">Rename workspace</Button>
  </DialogTrigger>
  <DialogContent>
    <DialogHeader>
      <DialogTitle>Rename workspace</DialogTitle>
      <DialogDescription>This updates the name everywhere.</DialogDescription>
    </DialogHeader>
    <div className="grid gap-2">
      <Label htmlFor="name">Name</Label>
      <Input id="name" defaultValue="Acme Inc" />
    </div>
    <DialogFooter>
      <DialogClose asChild>
        <Button variant="outline">Cancel</Button>
      </DialogClose>
      <Button>Save</Button>
    </DialogFooter>
  </DialogContent>
</Dialog>`,
      render: (
        <Dialog>
          <DialogTrigger asChild>
            <Button variant="outline">Rename workspace</Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Rename workspace</DialogTitle>
              <DialogDescription>This updates the name everywhere.</DialogDescription>
            </DialogHeader>
            <div className="grid gap-2">
              <Label htmlFor="docs-dialog-name">Name</Label>
              <Input id="docs-dialog-name" defaultValue="Acme Inc" />
            </div>
            <DialogFooter>
              <DialogClose asChild>
                <Button variant="outline">Cancel</Button>
              </DialogClose>
              <Button>Save</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ),
    },
  ],
  sizes: {
    columns: ['Spec', 'Value'],
    rows: [
      ['Max width', '512px (sm:max-w-lg), centered'],
      ['Padding', '24px (p-6)'],
      ['Radius', 'rounded-lg'],
    ],
  },
  props: [
    {
      component: 'Dialog',
      props: [
        { prop: 'open', type: 'boolean', description: 'Controlled open state.' },
        { prop: 'defaultOpen', type: 'boolean', default: 'false' },
        { prop: 'onOpenChange', type: '(open: boolean) => void' },
      ],
    },
    {
      component: 'DialogContent',
      props: [
        {
          prop: 'showCloseButton',
          type: 'boolean',
          default: 'true',
          description: 'Renders the top-right close button.',
        },
      ],
    },
    {
      component: 'DialogTrigger / DialogClose',
      props: [
        {
          prop: 'asChild',
          type: 'boolean',
          default: 'false',
          description: 'Render on your own button element.',
        },
      ],
    },
  ],
  accessibility: [
    'Focus is trapped inside the dialog; Escape and the overlay close it.',
    'DialogTitle and DialogDescription are wired to aria-labelledby / aria-describedby; always include a title.',
  ],
};
