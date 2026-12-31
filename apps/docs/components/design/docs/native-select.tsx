import { Label } from '@repo/ui/label';
import { NativeSelect } from '@repo/ui/native-select';
import type { ComponentDoc } from '../types';

const roles = (
  <>
    <option value="admin">Admin</option>
    <option value="member">Member</option>
    <option value="viewer">Viewer</option>
  </>
);

export const doc: ComponentDoc = {
  slug: 'native-select',
  name: 'NativeSelect',
  lead: 'Dropdown for uncontrolled forms. A styled native select that submits with the form and accepts every standard select attribute.',
  importStatement: "import { NativeSelect } from '@repo/ui/native-select';",
  examples: [
    {
      id: 'default',
      title: 'Default',
      whenToUse:
        'Use NativeSelect wherever a plain <select> would go: a form post that reads the value off FormData. Reach for Select when the value is controlled React state and the menu needs custom item rendering.',
      code: `<NativeSelect name="role" defaultValue="member">
  <option value="admin">Admin</option>
  <option value="member">Member</option>
  <option value="viewer">Viewer</option>
</NativeSelect>`,
      render: (
        <NativeSelect name="role" defaultValue="member" aria-label="Role">
          {roles}
        </NativeSelect>
      ),
    },
    {
      id: 'with-label',
      title: 'With label',
      whenToUse: 'Pair with a Label connected via htmlFor, the same as Input.',
      code: `<div className="grid gap-2">
  <Label htmlFor="role">Role</Label>
  <NativeSelect id="role" name="role" className="w-full" defaultValue="member">
    <option value="admin">Admin</option>
    <option value="member">Member</option>
  </NativeSelect>
</div>`,
      render: (
        <div className="grid w-full max-w-xs gap-2">
          <Label htmlFor="docs-native-select-role">Role</Label>
          <NativeSelect
            id="docs-native-select-role"
            name="role"
            className="w-full"
            defaultValue="member"
          >
            {roles}
          </NativeSelect>
        </div>
      ),
    },
    {
      id: 'sizes',
      title: 'Sizes',
      whenToUse:
        'Sizes come from the shared control ladder, so a NativeSelect, an Input and a Button at the same size are the same height. Never set a height class on a control.',
      code: `<NativeSelect size="sm">...</NativeSelect>
<NativeSelect size="md">...</NativeSelect>
<NativeSelect size="lg">...</NativeSelect>`,
      render: (
        <div className="flex flex-wrap items-center gap-3">
          <NativeSelect size="sm" defaultValue="member" aria-label="Role, small">
            {roles}
          </NativeSelect>
          <NativeSelect size="md" defaultValue="member" aria-label="Role, medium">
            {roles}
          </NativeSelect>
          <NativeSelect size="lg" defaultValue="member" aria-label="Role, large">
            {roles}
          </NativeSelect>
        </div>
      ),
    },
    {
      id: 'width',
      title: 'Width',
      whenToUse:
        'className lands on the wrapper, so width classes go there. Use selectClassName only to restyle the select itself.',
      code: `<NativeSelect className="w-full" defaultValue="long">...</NativeSelect>`,
      render: (
        <div className="w-full max-w-xs">
          <NativeSelect className="w-full" defaultValue="long" aria-label="Long label">
            <option value="long">A very long option label that fills the control</option>
            <option value="short">Short</option>
          </NativeSelect>
        </div>
      ),
    },
    {
      id: 'disabled',
      title: 'Disabled',
      code: `<NativeSelect disabled defaultValue="viewer">...</NativeSelect>`,
      render: (
        <NativeSelect disabled defaultValue="viewer" aria-label="Role, disabled">
          {roles}
        </NativeSelect>
      ),
    },
  ],
  props: [
    {
      component: 'NativeSelect',
      props: [
        {
          prop: 'size',
          type: "'xs' | 'sm' | 'md' | 'lg' | 'xl' | '2xl'",
          default: "'lg'",
          description:
            'Rung on the shared control ladder. The same size is the same height on a Button, an Input and a SelectTrigger.',
        },
        {
          prop: 'touchTarget',
          type: "boolean | 'sm' | 'md'",
          default: 'false',
          description:
            'Grow to the 44px mobile hit area, back to the rung height at the sm breakpoint (or md when passed).',
        },
        {
          prop: 'className',
          type: 'string',
          description: 'Layout classes for the wrapper. Width goes here.',
        },
        {
          prop: 'selectClassName',
          type: 'string',
          description: 'Escape hatch for the select element itself. Rarely needed.',
        },
        {
          prop: '...props',
          type: "Omit<React.ComponentProps<'select'>, 'size'>",
          description: 'All native select attributes pass through to the select.',
        },
      ],
    },
  ],
};
