import type { StorybookConfig } from '@storybook/react-vite';

const config: StorybookConfig = {
  // addon-docs for a docs page, to check that inspection stays off in docs mode.
  addons: ['@storybook/addon-docs', './local-preset.ts'],
  framework: '@storybook/react-vite',
  // The browser-test image fixtures, served at the root (`/r800.png`).
  staticDirs: ['../browser-test/fixtures'],
  stories: ['../stories/**/*.stories.@(ts|tsx)'],
};

export default config;
