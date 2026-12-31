import { Tabs, TabsContent, TabsList, TabsTrigger } from '@repo/ui/tabs';
import type { ComponentDoc } from '../types';

export const doc: ComponentDoc = {
  slug: 'tabs',
  name: 'Tabs',
  lead: 'Switch between related panels in place, built on the Radix Tabs primitive. Use PageTabs for top-level page section navigation.',
  importStatement: "import { Tabs, TabsList, TabsTrigger, TabsContent } from '@repo/ui/tabs';",
  examples: [
    {
      id: 'default',
      title: 'Default (segmented)',
      code: `<Tabs defaultValue="account" className="w-80">
  <TabsList>
    <TabsTrigger value="account">Account</TabsTrigger>
    <TabsTrigger value="password">Password</TabsTrigger>
  </TabsList>
  <TabsContent value="account">Manage your account details.</TabsContent>
  <TabsContent value="password">Change your password.</TabsContent>
</Tabs>`,
      render: (
        <Tabs defaultValue="account" className="w-80">
          <TabsList>
            <TabsTrigger value="account">Account</TabsTrigger>
            <TabsTrigger value="password">Password</TabsTrigger>
          </TabsList>
          <TabsContent value="account" className="text-sm">
            Manage your account details.
          </TabsContent>
          <TabsContent value="password" className="text-sm">
            Change your password.
          </TabsContent>
        </Tabs>
      ),
    },
    {
      id: 'line',
      title: 'Line variant',
      whenToUse:
        'The line variant sits flush on content surfaces; the default segmented variant works best for small inline switchers.',
      code: `<Tabs defaultValue="overview" className="w-80">
  <TabsList variant="line">
    <TabsTrigger value="overview">Overview</TabsTrigger>
    <TabsTrigger value="activity">Activity</TabsTrigger>
    <TabsTrigger value="settings">Settings</TabsTrigger>
  </TabsList>
  <TabsContent value="overview">Project overview.</TabsContent>
  <TabsContent value="activity">Recent activity.</TabsContent>
  <TabsContent value="settings">Project settings.</TabsContent>
</Tabs>`,
      render: (
        <Tabs defaultValue="overview" className="w-80">
          <TabsList variant="line">
            <TabsTrigger value="overview">Overview</TabsTrigger>
            <TabsTrigger value="activity">Activity</TabsTrigger>
            <TabsTrigger value="settings">Settings</TabsTrigger>
          </TabsList>
          <TabsContent value="overview" className="text-sm">
            Project overview.
          </TabsContent>
          <TabsContent value="activity" className="text-sm">
            Recent activity.
          </TabsContent>
          <TabsContent value="settings" className="text-sm">
            Project settings.
          </TabsContent>
        </Tabs>
      ),
    },
    {
      id: 'disabled',
      title: 'Disabled trigger',
      code: `<TabsTrigger value="billing" disabled>Billing</TabsTrigger>`,
      render: (
        <Tabs defaultValue="general" className="w-80">
          <TabsList>
            <TabsTrigger value="general">General</TabsTrigger>
            <TabsTrigger value="billing" disabled>
              Billing
            </TabsTrigger>
          </TabsList>
          <TabsContent value="general" className="text-sm">
            General settings.
          </TabsContent>
        </Tabs>
      ),
    },
  ],
  props: [
    {
      component: 'Tabs',
      props: [
        { prop: 'value', type: 'string', description: 'Controlled active tab.' },
        { prop: 'defaultValue', type: 'string' },
        { prop: 'onValueChange', type: '(value: string) => void' },
        {
          prop: 'orientation',
          type: "'horizontal' | 'vertical'",
          default: "'horizontal'",
        },
      ],
    },
    {
      component: 'TabsList',
      props: [
        {
          prop: 'variant',
          type: "'default' | 'line'",
          default: "'default'",
          description: 'Segmented pill list or underline style.',
        },
      ],
    },
    {
      component: 'TabsTrigger',
      props: [
        { prop: 'value', type: 'string', description: 'Matches a TabsContent value. Required.' },
        { prop: 'disabled', type: 'boolean', default: 'false' },
      ],
    },
  ],
  accessibility: [
    'Arrow keys move between triggers; the panel is linked via aria-controls.',
    'Keep tab labels short; truncation hides the only identifier.',
  ],
};
