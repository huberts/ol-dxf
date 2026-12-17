import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const core = fileURLToPath(new URL('../../src/core/', import.meta.url));

function sources(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? sources(`${directory}${entry.name}/`) : entry.name.endsWith('.ts') ? [`${directory}${entry.name}`] : [],
  );
}

describe('the core', () => {
  it('imports only its own files', () => {
    // the core is published as `ol-dxf/core` for use without OpenLayers: an import of `ol/...`, or of the
    // package itself (which the editor offers, and which leads to the entry point with OpenLayers), breaks that
    const foreign: string[] = [];
    for (const file of sources(core)) {
      for (const [, specifier] of readFileSync(file, 'utf8').matchAll(/\bfrom\s+'([^']+)'/g)) {
        if (!specifier.startsWith('./') && !specifier.startsWith('../')) foreign.push(`${file.slice(core.length)}: ${specifier}`);
      }
    }
    expect(foreign).toEqual([]);
  });
});
