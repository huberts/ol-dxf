import { register } from 'ol/proj/proj4.js';
import proj4 from 'proj4';

import type { Extent } from 'ol-dxf';

export interface DemoProjection {
  code: string;
  name: string;
  /** proj4 definition; missing for systems that OpenLayers knows by itself. */
  definition?: string;
  /** Where coordinates of this system lie: `[minX, minY, maxX, maxY]`. Used to guess the system of a drawing. */
  bounds: Extent;
}

const pl2000 = (zone: number, meridian: number): DemoProjection => ({
  code: `EPSG:${2171 + zone}`,
  name: `PL-2000 strefa ${zone} / zone ${zone} (EPSG:${2171 + zone})`,
  definition: `+proj=tmerc +lat_0=0 +lon_0=${meridian} +k=0.999923 +x_0=${zone}500000 +y_0=0 +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs`,
  bounds: [zone * 1e6 + 3e5, 5.4e6, zone * 1e6 + 7e5, 6.1e6],
});

/** Systems offered by the demo. The library itself works with any system registered in OpenLayers. */
export const PROJECTIONS: DemoProjection[] = [
  pl2000(5, 15),
  pl2000(6, 18),
  pl2000(7, 21),
  pl2000(8, 24),
  {
    code: 'EPSG:2180',
    name: 'PL-1992 (EPSG:2180)',
    definition: '+proj=tmerc +lat_0=0 +lon_0=19 +k=0.9993 +x_0=500000 +y_0=-5300000 +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs',
    bounds: [1.4e5, 1e5, 9e5, 8e5],
  },
  { code: 'EPSG:4326', name: 'WGS 84 (EPSG:4326)', bounds: [-180, -90, 180, 90] },
  { code: 'EPSG:3857', name: 'Web Mercator (EPSG:3857)', bounds: [-2.1e7, -2.1e7, 2.1e7, 2.1e7] },
];

export function registerProjections(): void {
  for (const projection of PROJECTIONS) {
    if (projection.definition) proj4.defs(projection.code, projection.definition);
  }
  register(proj4);
}

function within(extent: Extent, bounds: Extent): boolean {
  return extent[0] >= bounds[0] && extent[1] >= bounds[1] && extent[2] <= bounds[2] && extent[3] <= bounds[3];
}

/**
 * Guesses the system of a drawing from where its coordinates lie. Polish systems do not overlap, so the
 * first match is the answer; Web Mercator is never guessed, because nearly everything fits in it.
 */
export function detectProjection(extent: Extent): { projection: DemoProjection; swapped: boolean } | undefined {
  const candidates = PROJECTIONS.filter((projection) => projection.code !== 'EPSG:3857');
  const direct = candidates.find((projection) => within(extent, projection.bounds));
  if (direct) return { projection: direct, swapped: false };
  // surveying software often writes northing as X and easting as Y
  const swappedExtent: Extent = [extent[1], extent[0], extent[3], extent[2]];
  const swapped = candidates.find((projection) => within(swappedExtent, projection.bounds));
  return swapped ? { projection: swapped, swapped: true } : undefined;
}
