import type { Preview } from '@storybook/react';
import { withThemeByDataAttribute } from '@storybook/addon-themes';

import './preview.css';

/**
 * Light/dark theme decorator.
 *
 * theme.css selects on BOTH `[data-theme='dark']` and `.dark` (and same for
 * light), so the decorator must set both. addon-themes sets the data-attr;
 * we mirror it as a class via a custom decorator below.
 */
const preview: Preview = {
  parameters: {
    layout: 'centered',
    backgrounds: { disable: true },
    controls: {
      matchers: {
        color: /(background|color)$/i,
        date: /Date$/i,
      },
    },
  },
  decorators: [
    withThemeByDataAttribute({
      themes: { light: 'light', dark: 'dark' },
      defaultTheme: 'light',
      attributeName: 'data-theme',
    }),
    (Story, context) => {
      const theme = (context.globals.theme as string) || 'light';
      const root = document.documentElement;
      root.classList.toggle('dark', theme === 'dark');
      root.classList.toggle('light', theme === 'light');
      return Story();
    },
  ],
};

export default preview;
