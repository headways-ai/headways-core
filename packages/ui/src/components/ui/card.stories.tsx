import * as React from 'react';
import type { Meta, StoryObj } from '@storybook/react';
import { Card, CardHeader, CardTitle, CardSubtitle, CardContent, CardFooter } from './card';
import { Button } from './button';
import { Input } from './input';
import { Label } from './label';

const meta = {
  title: 'UI/Card',
  component: Card,
} satisfies Meta<typeof Card>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  render: () => (
    <Card style={{ width: '100%', maxWidth: '380px' }}>
      <CardHeader>
        <CardTitle>Card Title</CardTitle>
        <CardSubtitle>Card description with supporting text.</CardSubtitle>
      </CardHeader>
      <CardContent>
        <p>Card content goes here.</p>
      </CardContent>
      <CardFooter>
        <Button>Action</Button>
      </CardFooter>
    </Card>
  ),
};

export const Interactive: Story = {
  render: () => (
    <Card asChild interactive style={{ width: '100%', maxWidth: '380px' }}>
      <a href="#card">
        <CardHeader>
          <CardTitle>Clickable card</CardTitle>
          <CardSubtitle>The whole card is a link; hover tints the surface.</CardSubtitle>
        </CardHeader>
        <CardContent>
          <p>Use asChild to render the card as a link or button.</p>
        </CardContent>
      </a>
    </Card>
  ),
};

export const WithForm: Story = {
  render: () => (
    <Card style={{ width: '100%', maxWidth: '380px' }}>
      <CardHeader>
        <CardTitle>Create account</CardTitle>
        <CardSubtitle>Enter your details below.</CardSubtitle>
      </CardHeader>
      <CardContent>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <div>
            <Label htmlFor="name">Name</Label>
            <Input id="name" placeholder="Jane Smith" />
          </div>
          <div>
            <Label htmlFor="email">Email</Label>
            <Input id="email" type="email" placeholder="jane@company.com" />
          </div>
        </div>
      </CardContent>
      <CardFooter style={{ display: 'flex', justifyContent: 'flex-end' }}>
        <Button>Submit</Button>
      </CardFooter>
    </Card>
  ),
};
