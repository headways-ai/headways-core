import * as React from 'react';
import type { Meta, StoryObj } from '@storybook/react';
import { AuthDivider, AuthScreen, GoogleIcon, MicrosoftIcon } from './auth-screen';
import { Button } from './button';
import { Input } from './input';

/**
 * Full-page sign-in surface. It follows the app's resolved theme, so the light
 * and dark snapshots differ. The logo is an inline SVG node so the story needs
 * no static assets.
 */
const meta: Meta<typeof AuthScreen> = {
  title: 'Layout/AuthScreen',
  component: AuthScreen,
  parameters: { layout: 'fullscreen' },
  tags: ['layout'],
};

export default meta;
type Story = StoryObj<typeof AuthScreen>;

function Logomark() {
  return (
    <svg aria-hidden="true" width="56" height="56" viewBox="0 0 56 56" className="text-foreground">
      <rect
        x="4"
        y="4"
        width="48"
        height="48"
        rx="12"
        fill="none"
        stroke="currentColor"
        strokeWidth="3"
      />
      <path
        d="M18 38V18m20 20V18M18 28h20"
        stroke="currentColor"
        strokeWidth="3"
        strokeLinecap="round"
      />
    </svg>
  );
}

// Mirrors the production login page: external providers stack as outline
// buttons, one per row, whatever their number.
function socialButtonRow(children: Array<React.ReactNode>) {
  return <div className="grid gap-3">{children}</div>;
}

function SocialButton({ icon, label }: { icon: React.ReactNode; label: string }) {
  return (
    <Button variant="outline" size="2xl" className="w-full gap-2.5">
      {icon} {label}
    </Button>
  );
}

// The methods below the divider share one filled-ink treatment and one size.
function MethodButton({ label }: { label: string }) {
  return (
    <Button
      variant="primary"
      size="2xl"
      className="bg-foreground text-background hover:bg-foreground/90 w-full"
    >
      {label}
    </Button>
  );
}

function SignInForm() {
  return (
    <div className="grid gap-3">
      {socialButtonRow([
        <SocialButton key="google" icon={<GoogleIcon />} label="Sign in with Google" />,
      ])}
      <AuthDivider />
      <div className="grid gap-3">
        <MethodButton label="Sign in with email link" />
        <MethodButton label="Sign in with passkey" />
        <MethodButton label="Sign in with account" />
      </div>
    </div>
  );
}

// A sub-step: its own title, its own copy, a back control on the header row,
// and a primary-green submit.
function EmailStepForm() {
  return (
    <form className="grid gap-4">
      <Input type="email" placeholder="Email" aria-label="Email" />
      <Button variant="primary" size="2xl" className="w-full">
        Send sign-in link
      </Button>
    </form>
  );
}

function BothProvidersForm() {
  return (
    <div className="grid gap-3">
      {socialButtonRow([
        <SocialButton key="google" icon={<GoogleIcon />} label="Sign in with Google" />,
        <SocialButton key="microsoft" icon={<MicrosoftIcon />} label="Sign in with Microsoft" />,
      ])}
      <AuthDivider />
      <div className="grid gap-3">
        <MethodButton label="Sign in with email link" />
        <MethodButton label="Sign in with passkey" />
        <MethodButton label="Sign in with account" />
      </div>
    </div>
  );
}

export const Default: Story = {
  render: () => (
    <AuthScreen
      logo={<Logomark />}
      title="Sign in to Headways"
      description="Use your work email to continue."
      footer="By continuing you agree to the Terms of Service and Privacy Policy."
    >
      <SignInForm />
    </AuthScreen>
  ),
};

export const Minimal: Story = {
  render: () => (
    <AuthScreen logo={<Logomark />} title="Welcome back">
      <Button variant="outline" size="2xl" className="w-full gap-2.5">
        <GoogleIcon />
        Continue with Google
      </Button>
    </AuthScreen>
  ),
};

export const SubStepWithBack: Story = {
  render: () => (
    <AuthScreen
      logo={<Logomark />}
      title="Sign in with email"
      description="We send a one-time link to your inbox. No password needed."
      onBack={() => undefined}
      footer="By continuing you agree to the Terms of Service and Privacy Policy."
    >
      <EmailStepForm />
    </AuthScreen>
  ),
};

export const BothProviders: Story = {
  render: () => (
    <AuthScreen
      logo={<Logomark />}
      title="Currently invite-only"
      description="Sign in with your invite link. Don't have one? Schedule a demo to get started."
      footer="By continuing you agree to the Terms of Service and Privacy Policy."
    >
      <BothProvidersForm />
    </AuthScreen>
  ),
};

export const MicrosoftOnly: Story = {
  render: () => (
    <AuthScreen
      logo={<Logomark />}
      title="Currently invite-only"
      description="Sign in with your invite link. Don't have one? Schedule a demo to get started."
    >
      <div className="grid gap-3">
        <SocialButton icon={<MicrosoftIcon />} label="Sign in with Microsoft" />
      </div>
    </AuthScreen>
  ),
};
