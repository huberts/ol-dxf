import type Feature from 'ol/Feature.js';
import type LineString from 'ol/geom/LineString.js';
import type MultiPolygon from 'ol/geom/MultiPolygon.js';
import type Point from 'ol/geom/Point.js';
import type Polygon from 'ol/geom/Polygon.js';
import { fromLonLat } from 'ol/proj.js';
import { describe, expect, it } from 'vitest';

import { DxfError, drawingToFeatures, dxf2features, parseDxf } from 'ol-dxf';
import { dxf, entity, lineType } from '../helpers/dxf.js';

const square = (size: number): [number, number][] => [[10, -size], [20, -size], [10, size], [20, -size], [10, size], [20, size], [10, -size], [20, size]];
const hatch = (paths: [number, number][][]) =>
  entity('HATCH', [10, 0], [20, 0], [2, 'SOLID'], [70, 1], [91, paths.length], ...paths.flatMap((path): [number, number][] => [[92, 2], [72, 0], [73, 1], [93, 4], ...path, [97, 0]]), [98, 0]);

function properties(feature: Feature): Record<string, unknown> {
  const { geometry: _geometry, ...rest } = feature.getProperties();
  return rest;
}

describe('dxf2features', () => {
  it('makes a point feature for a POINT', () => {
    const [feature] = dxf2features(dxf({ entities: [entity('POINT', [5, 'A1'], [8, 'SURVEY'], [62, 1], [10, 3], [20, 4])] }));
    expect(feature.getGeometry()!.getType()).toBe('Point');
    expect((feature.getGeometry() as Point).getCoordinates()).toEqual([3, 4]);
    expect(properties(feature)).toEqual({ layer: 'SURVEY', color: [255, 0, 0], entity: 'POINT', handle: 'A1' });
  });

  it('makes line strings for lines and repeats the first point of closed polylines', () => {
    const [open, closed] = dxf2features(
      dxf({
        lineTypes: [lineType('DASHED', [2, -1])],
        entities: [
          entity('LINE', [10, 0], [20, 0], [11, 5], [21, 5]),
          entity('LWPOLYLINE', [6, 'DASHED'], [370, 50], [43, 0.4], [70, 1], [10, 0], [20, 0], [10, 4], [20, 0], [10, 4], [20, 3]),
        ],
      }),
    );
    expect((open.getGeometry() as LineString).getCoordinates()).toEqual([[0, 0], [5, 5]]);
    expect((closed.getGeometry() as LineString).getCoordinates()).toEqual([[0, 0], [4, 0], [4, 3], [0, 0]]);
    expect(properties(closed)).toEqual({ layer: '0', color: [0, 0, 0], entity: 'LWPOLYLINE', lineDash: [2, 1], lineWidth: 0.5, strokeWidth: 0.4 });
  });

  it('makes polygons for fills', () => {
    const [single, multi] = dxf2features(dxf({ entities: [hatch([square(2), square(1)]), hatch([square(1), square(1).map(([code, value]): [number, number] => [code, value + 50])])] }));
    expect(single.getGeometry()!.getType()).toBe('Polygon');
    expect((single.getGeometry() as Polygon).getLinearRingCount()).toBe(2);
    expect(single.get('hatch')).toBe('solid');
    expect(multi.getGeometry()!.getType()).toBe('MultiPolygon');
    expect((multi.getGeometry() as MultiPolygon).getPolygons()).toHaveLength(2);
  });

  it('makes point features with text properties for texts', () => {
    const [feature] = dxf2features(dxf({ entities: [entity('TEXT', [10, 1], [20, 2], [40, 2.5], [1, 'Label'], [50, 30], [72, 1], [11, 3], [21, 4])] }));
    expect((feature.getGeometry() as Point).getCoordinates()).toEqual([3, 4]);
    expect(properties(feature)).toEqual({
      layer: '0',
      color: [0, 0, 0],
      entity: 'TEXT',
      text: 'Label',
      textHeight: 2.5,
      textRotation: 30,
      textAlign: 'center',
      textBaseline: 'alphabetic',
    });
  });

  it('names the block and the pattern', () => {
    const features = dxf2features(
      dxf({
        blocks: { TREE: [entity('POINT', [10, 0], [20, 0])] },
        entities: [
          entity('INSERT', [2, 'TREE'], [10, 1], [20, 1]),
          entity('HATCH', [10, 0], [20, 0], [2, 'ANSI31'], [70, 0], [91, 1], [92, 2], [72, 0], [73, 1], [93, 4], ...square(1), [97, 0]),
        ],
      }),
    );
    expect(features[0].get('block')).toBe('TREE');
    expect(features[1].get('hatch')).toBe('pattern');
    expect(features[1].get('hatchPattern')).toBe('ANSI31');
  });

  it('keeps the drawing order', () => {
    const features = dxf2features(dxf({ entities: [entity('POINT', [10, 1], [20, 0]), entity('POINT', [10, 2], [20, 0]), entity('POINT', [10, 3], [20, 0])] }));
    expect(features.map((feature) => (feature.getGeometry() as Point).getCoordinates()[0])).toEqual([1, 2, 3]);
  });

  it('passes parse options on', () => {
    const [feature] = dxf2features(dxf({ entities: [entity('POINT', [10, 3], [20, 4])] }), { swapXY: true });
    expect((feature.getGeometry() as Point).getCoordinates()).toEqual([4, 3]);
  });
});

describe('projections', () => {
  // a drawing in geographic coordinates: at 60° north a degree of longitude is half as long as a degree of latitude
  const text = dxf({
    lineTypes: [lineType('DASHED', [0.002, -0.001])],
    entities: [
      entity('LINE', [6, 'DASHED'], [10, 18], [20, 60], [11, 18.01], [21, 60]),
      entity('TEXT', [10, 18], [20, 60], [40, 0.001], [1, 'x'], [50, 45]),
      entity('TEXT', [10, 18], [20, 0], [40, 0.001], [1, 'x'], [50, 45]),
      entity('LWPOLYLINE', [43, 0.001], [10, 18], [20, 0], [10, 18.01], [20, 0]),
    ],
  });

  it('leaves coordinates alone unless both projections are given', () => {
    for (const options of [{}, { dataProjection: 'EPSG:4326' }, { featureProjection: 'EPSG:3857' }, { dataProjection: 'EPSG:3857', featureProjection: 'EPSG:3857' }]) {
      const [line] = dxf2features(text, options);
      expect((line.getGeometry() as LineString).getCoordinates()).toEqual([[18, 60], [18.01, 60]]);
      expect(line.get('lineDash')).toEqual([0.002, 0.001]);
    }
  });

  it('transforms geometries to the projection of the map', () => {
    const [line] = dxf2features(text, { dataProjection: 'EPSG:4326', featureProjection: 'EPSG:3857' });
    const [start, end] = (line.getGeometry() as LineString).getCoordinates();
    const expected = [fromLonLat([18, 60]), fromLonLat([18.01, 60])];
    expect(start[0]).toBeCloseTo(expected[0][0], 3);
    expect(start[1]).toBeCloseTo(expected[0][1], 3);
    expect(end[0]).toBeCloseTo(expected[1][0], 3);
  });

  it('rescales lengths stored in properties', () => {
    const metresPerDegree = fromLonLat([1, 0])[0];
    const [line, , equatorText, wide] = dxf2features(text, { dataProjection: 'EPSG:4326', featureProjection: 'EPSG:3857' });
    const dash = line.get('lineDash') as number[];
    expect(dash[0] / (0.002 * metresPerDegree)).toBeCloseTo(1, 4);
    expect(dash[1] / (0.001 * metresPerDegree)).toBeCloseTo(1, 4);
    expect((wide.get('strokeWidth') as number) / (0.001 * metresPerDegree)).toBeCloseTo(1, 4);
    // along the diagonal both axes of the projection contribute equally at the equator
    expect((equatorText.get('textHeight') as number) / (0.001 * metresPerDegree)).toBeCloseTo(1, 3);
  });

  it('turns texts with the projection', () => {
    const [, northText, equatorText] = dxf2features(text, { dataProjection: 'EPSG:4326', featureProjection: 'EPSG:3857' });
    expect(equatorText.get('textRotation')).toBeCloseTo(45, 3);
    // Mercator stretches north-south by 1 / cos(latitude): the diagonal gets steeper
    expect(northText.get('textRotation')).toBeCloseTo((Math.atan(2) * 180) / Math.PI, 2);
  });

  it('reports projections that OpenLayers does not know', () => {
    try {
      dxf2features(text, { dataProjection: 'EPSG:2177', featureProjection: 'EPSG:3857', locale: 'en' });
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(DxfError);
      expect((error as DxfError).key).toBe('error.unknownProjection');
      expect((error as DxfError).message).toBe('Unknown coordinate reference system: EPSG:2177.');
    }
    expect(() => dxf2features(text, { dataProjection: 'EPSG:4326', featureProjection: 'EPSG:0000' })).toThrowError('EPSG:0000');
  });

  it('converts an already parsed drawing', () => {
    const drawing = parseDxf(text);
    expect(drawingToFeatures(drawing)).toHaveLength(4);
    expect(drawingToFeatures(drawing, { dataProjection: 'EPSG:4326', featureProjection: 'EPSG:3857' })).toHaveLength(4);
    // the drawing itself is not modified by the transformation
    expect(drawing.shapes[0]).toMatchObject({ points: [[18, 60], [18.01, 60]], lineDash: [0.002, 0.001] });
  });
});
