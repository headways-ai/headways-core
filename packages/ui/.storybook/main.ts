import type { StorybookConfig } from '@storybook/react-vite';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath } from 'node:url';

/**
 * Storybook config for @repo/ui.
 *
 * - Storybook 10: addon-essentials' features (controls, actions, viewport,
 *   backgrounds, toolbars, measure, outline, highlight, docs) are built into
 *   core, so it is intentionally NOT listed here. Same for @storybook/test —
 *   that lived in v8 and is no longer needed.
 * - addon-a11y: axe-core powered a11y panel for parity verification.
 * - addon-themes: powers the light/dark toolbar toggle (see preview.ts).
 * - Tailwind v4 Vite plugin is injected so preview.css (which imports
 *   theme.css + the @theme inline mappings) compiles utilities like
 *   `bg-surface-100` against the real design-spec tokens.
 */
const config: StorybookConfig = {
  // The web app's messaging presentation: only these files, so unrelated web
  // stories are not swept in.
  stories: ['../src/**/*.stories.@(ts|tsx)', '../../../apps/web/app/components/*.stories.tsx'],
  // Serve the web app's public dir so brand assets resolved by convention
  // (e.g. Logo's /connector-logos/<brand>.svg) render with real artwork.
  staticDirs: ['../../../apps/web/public'],
  addons: ['@storybook/addon-a11y', '@storybook/addon-themes'],
  framework: {
    name: '@storybook/react-vite',
    options: {},
  },
  async viteFinal(viteConfig) {
    viteConfig.plugins = [...(viteConfig.plugins ?? []), tailwindcss()];
    // The web-app story is built by this config, not apps/web/vite.config.ts, so
    // its `#app` imports need the alias here or the build cannot resolve them.
    viteConfig.resolve = {
      ...(viteConfig.resolve ?? {}),
      alias: [
        ...(Array.isArray(viteConfig.resolve?.alias) ? viteConfig.resolve.alias : []),
        {
          find: '#app',
          replacement: fileURLToPath(new URL('../../../apps/web/app', import.meta.url)),
        },
      ],
    };
    return viteConfig;
  },
};

export default config;
