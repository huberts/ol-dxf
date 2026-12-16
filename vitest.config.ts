import { fileURLToPath } from 'node:url';

import { defineConfig } from 'vitest/config';

const ol6 = fileURLToPath(new URL('./node_modules/ol6', import.meta.url));

/**
 * The suite runs twice: with the current OpenLayers and with OpenLayers 6, the oldest supported line,
 * which some applications that embed this library still use.
 */
export default defineConfig({
  test: {
    projects: [
      {
        test: { name: 'ol-latest', include: ['test/**/*.test.ts'] },
      },
      {
        resolve: { alias: [{ find: /^ol\//, replacement: `${ol6}/` }] },
        test: {
          name: 'ol-6',
          env: { EXPECTED_OL_MAJOR: '6' },
          include: ['test/ol/**/*.test.ts'],
          server: { deps: { inline: [/ol6/] } },
        },
      },
    ],
  },
});
