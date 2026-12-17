import { fileURLToPath } from 'node:url';

import { defineConfig } from 'vitest/config';

const ol6 = fileURLToPath(new URL('./node_modules/ol6', import.meta.url));

/**
 * Tests import the library by its package name, as applications do. The name has to lead to the sources:
 * without the alias Node resolves it to the last build in `dist/`, and the tests would check stale code.
 */
const sources = { find: /^ol-dxf$/, replacement: fileURLToPath(new URL('./src/index.ts', import.meta.url)) };

/**
 * The suite runs twice: with the current OpenLayers and with OpenLayers 6, the oldest supported line,
 * which some applications that embed this library still use.
 */
export default defineConfig({
  test: {
    projects: [
      {
        resolve: { alias: [sources] },
        test: { name: 'ol-latest', include: ['test/**/*.test.ts'] },
      },
      {
        resolve: { alias: [sources, { find: /^ol\//, replacement: `${ol6}/` }] },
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
