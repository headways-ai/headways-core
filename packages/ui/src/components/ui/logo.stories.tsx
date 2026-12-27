import * as React from 'react';
import type { Meta, StoryObj } from '@storybook/react';
import { Logo, LogoGroup } from './logo';

// Storybook serves apps/web/public via staticDirs (.storybook/main.ts), so
// these stories render the real brand SVGs from /connector-logos/.
const KNOWN_BRANDS = ['slack', 'notion', 'google-drive', 'gmail', 'outlook', 'confluence'];

const meta = {
  title: 'UI/Logo',
  component: Logo,
  argTypes: {
    size: { control: 'select', options: [16, 24, 32, 40] },
    layout: { control: 'select', options: ['square', 'full'] },
    shape: { control: 'select', options: ['square', 'circle'] },
  },
} satisfies Meta<typeof Logo>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  args: { brand: 'notion' },
};

export const Sizes: Story = {
  args: { brand: 'notion' },
  render: () => (
    <div className="flex items-end gap-4">
      {([16, 24, 32, 40] as const).map((size) => (
        <div key={size} className="flex flex-col items-center gap-1.5">
          <Logo brand="notion" size={size} />
          <span className="text-foreground-light text-xs">{size}</span>
        </div>
      ))}
    </div>
  ),
};

export const LayoutFull: Story = {
  args: { brand: 'notion', layout: 'full' },
  render: () => (
    <div className="flex flex-col items-start gap-3">
      {([16, 24, 32, 40] as const).map((size) => (
        <Logo key={size} brand="notion" layout="full" size={size} />
      ))}
    </div>
  ),
};

export const KnownBrands: Story = {
  args: { brand: 'slack' },
  render: () => (
    <div className="flex items-center gap-4">
      {KNOWN_BRANDS.map((brand) => (
        <div key={brand} className="flex flex-col items-center gap-1.5">
          <Logo brand={brand} size={32} />
          <span className="text-foreground-light text-xs">{brand}</span>
        </div>
      ))}
    </div>
  ),
};

/**
 * Variant provider slugs (Nango-style) resolve to their base brand's mark
 * through the generated manifest — one canonical file per brand, no
 * duplicate assets.
 */
export const VariantAliases: Story = {
  args: { brand: 'linear-mcp' },
  render: () => (
    <div className="flex items-center gap-4">
      {['linear-mcp', 'github-app', 'google-mail', 'netsuite-tba', 'jira-basic'].map((brand) => (
        <div key={brand} className="flex flex-col items-center gap-1.5">
          <Logo brand={brand} size={32} />
          <span className="text-foreground-light text-xs">{brand}</span>
        </div>
      ))}
    </div>
  ),
};

export const FallbackInitials: Story = {
  args: { brand: 'unknown-tool' },
  render: () => (
    <div className="flex items-center gap-3">
      {/* src intentionally broken: the mark falls back to the first initial. */}
      <Logo brand="unknown-tool" src="data:," />
      <Logo brand="zendesk" name="Zendesk" src="data:," />
      <Logo brand="hubspot" name="HubSpot" src="data:," shape="circle" />
      <Logo brand="acme-internal" name="Acme" src="data:," layout="full" />
    </div>
  ),
};

// `src={null}` renders the monogram directly, without ever mounting an <img> —
// used for registry (remote-MCP) connectors that have no bundled brand asset, so
// they don't fire a 404 request per card. (FallbackInitials, by contrast, mounts
// a broken <img> and falls back on its error event.)
export const NoAsset: Story = {
  // Catalog-only: renders the same monograms as FallbackInitials, so it adds no
  // unique pixels — skip the visual snapshot gate (no baseline to maintain).
  tags: ['no-snapshot'],
  args: { brand: 'internal-tool' },
  render: () => (
    <div className="flex items-center gap-3">
      <Logo brand="internal-tool" name="Internal Tool" src={null} />
      <Logo brand="com-example-mcp" name="Example" src={null} shape="circle" />
      <Logo brand="acme" name="Acme" src={null} layout="full" />
    </div>
  ),
};

const OVERFLOW_BRANDS = [...KNOWN_BRANDS, 'jira', 'zendesk', 'hubspot'];
const MAX_VISIBLE = 5;

/**
 * Mirrors the SkillCard usage: connectors beyond a max are sliced off and the
 * remainder is summarized with a "+N" count label after the group.
 */
export const GroupOverflow: Story = {
  args: { brand: 'slack' },
  render: () => (
    <div className="flex items-center gap-1.5">
      <LogoGroup>
        {OVERFLOW_BRANDS.slice(0, MAX_VISIBLE).map((brand) => (
          <Logo key={brand} brand={brand} size={16} shape="circle" />
        ))}
      </LogoGroup>
      <span className="text-foreground-lighter text-xs tabular-nums">
        +{OVERFLOW_BRANDS.length - MAX_VISIBLE}
      </span>
    </div>
  ),
};

export const Group: Story = {
  args: { brand: 'slack' },
  render: () => (
    <div className="flex flex-col gap-4">
      <LogoGroup>
        {KNOWN_BRANDS.map((brand) => (
          <Logo key={brand} brand={brand} shape="circle" />
        ))}
      </LogoGroup>
      <LogoGroup>
        <Logo brand="slack" size={16} shape="circle" />
        <Logo brand="notion" size={16} shape="circle" />
        <Logo brand="jira" size={16} shape="circle" />
      </LogoGroup>
    </div>
  ),
};

// Brands that ship a .dark variant in the manifest; the wrapper's `.dark`
// class activates the swap without touching the global theme toggle.
const DARK_VARIANT_BRANDS = ['notion', 'github', 'datadog', 'enigma', 'prisma', 'railway'];

export const DarkVariants: Story = {
  args: { brand: 'notion' },
  render: () => (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-4 rounded-lg bg-white p-4">
        {DARK_VARIANT_BRANDS.map((brand) => (
          <Logo key={brand} brand={brand} size={32} />
        ))}
      </div>
      <div className="dark bg-surface-100 flex items-center gap-4 rounded-lg p-4">
        {DARK_VARIANT_BRANDS.map((brand) => (
          <Logo key={brand} brand={brand} size={32} />
        ))}
      </div>
    </div>
  ),
};
