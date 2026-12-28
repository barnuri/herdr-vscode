import { fileURLToPath } from 'node:url';
import { mergeConfig } from 'vite';

const directory = (path) => fileURLToPath(new URL(path, import.meta.url));
const shared = directory('../../shared');

export default {
  framework: '@storybook/html-vite',
  stories: ['../stories/*.stories.js'],
  addons: ['@storybook/addon-a11y'],
  core: { disableTelemetry: true, disableWhatsNewNotifications: true },
  viteFinal(config) {
    return mergeConfig(config, {
      resolve: { alias: { '/shared': shared } },
      server: { fs: { allow: [directory('..'), directory('../../web/client'), shared] } },
    });
  },
};
