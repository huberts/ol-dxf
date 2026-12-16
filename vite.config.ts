import { fileURLToPath } from 'node:url';

import { defineConfig } from 'vite';

const path = (relative: string) => fileURLToPath(new URL(relative, import.meta.url));

/**
 * Two jobs:
 * - by default Vite serves and builds the demo application from `demo/`,
 * - `--mode core-umd` bundles the OpenLayers-independent core into one UMD file for applications without
 *   a module bundler (`<script>` tag or an AMD loader such as RequireJS).
 * The ES modules of the package itself are produced by `tsc` (see `npm run build`).
 */
export default defineConfig(({ mode }) => {
  if (mode === 'core-umd') {
    return {
      build: {
        target: 'es2017',
        outDir: 'dist',
        emptyOutDir: false,
        lib: {
          entry: path('./src/core/index.ts'),
          name: 'olDxfCore',
          formats: ['umd'],
          fileName: () => 'ol-dxf-core.umd.js',
        },
      },
    };
  }
  return {
    root: 'demo',
    base: './',
    resolve: { alias: { 'ol-dxf': path('./src/index.ts') } },
    build: { outDir: '../demo-dist', emptyOutDir: true },
    // the demo loads its sample drawing from the test fixtures
    server: { fs: { allow: ['..'] } },
  };
});
