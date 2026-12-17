import type Feature from 'ol/Feature.js';
import type LineString from 'ol/geom/LineString.js';
import type MultiLineString from 'ol/geom/MultiLineString.js';
import type MultiPolygon from 'ol/geom/MultiPolygon.js';
import type Point from 'ol/geom/Point.js';
import type Polygon from 'ol/geom/Polygon.js';
import { fromLonLat } from 'ol/proj.js';
import { describe, expect, it } from 'vitest';

import { DxfError, drawingToFeatures, dxfToFeatures, parseDxf } from 'ol-dxf';
import { dxf, entity, layer, lineType } from '../helpers/dxf.js';

const square = (size: number): [number, number][] => [[10, -size], [20, -size], [10, size], [20, -size], [10, size], [20, size], [10, -size], [20, size]];
const hatch = (paths: [number, number][][]) =>
  entity('HATCH', [10, 0], [20, 0], [2, 'SOLID'], [70, 1], [91, paths.length], ...paths.flatMap((path): [number, number][] => [[92, 2], [72, 0], [73, 1], [93, 4], ...path, [97, 0]]), [98, 0]);

function properties(feature: Feature): Record<string, unknown> {
  const { geometry: _geometry, ...rest } = feature.getProperties();
  return rest;
}

describe('dxfToFeatures', () => {
  it('makes a point feature for a POINT', () => {
    const [feature] = dxfToFeatures(dxf({ entities: [entity('POINT', [5, 'A1'], [8, 'SURVEY'], [62, 1], [10, 3], [20, 4])] }));
    expect(feature.getGeometry()!.getType()).toBe('Point');
    expect((feature.getGeometry() as Point).getCoordinates()).toEqual([3, 4]);
    expect(properties(feature)).toEqual({ layer: 'SURVEY', color: [255, 0, 0], entity: 'POINT', handle: 'A1' });
  });

  it('makes line strings for lines and repeats the first point of closed polylines', () => {
    const [open, closed] = dxfToFeatures(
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
    const [single, multi] = dxfToFeatures(dxf({ entities: [hatch([square(2), square(1)]), hatch([square(1), square(1).map(([code, value]): [number, number] => [code, value + 50])])] }));
    expect(single.getGeometry()!.getType()).toBe('Polygon');
    expect((single.getGeometry() as Polygon).getLinearRingCount()).toBe(2);
    expect(single.get('hatch')).toBe('solid');
    expect(multi.getGeometry()!.getType()).toBe('MultiPolygon');
    expect((multi.getGeometry() as MultiPolygon).getPolygons()).toHaveLength(2);
  });

  it('makes point features with text properties for texts', () => {
    const [feature] = dxfToFeatures(dxf({ entities: [entity('TEXT', [10, 1], [20, 2], [40, 2.5], [1, 'Label'], [50, 30], [72, 1], [11, 3], [21, 4])] }));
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
    const features = dxfToFeatures(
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

  it('makes one multi-line feature for the lines of a pattern hatch', () => {
    const pattern: [number, number][] = [[78, 1], [53, 0], [43, 0], [44, 0.5], [45, 0], [46, 2], [79, 0]];
    const [feature] = dxfToFeatures(
      dxf({ entities: [entity('HATCH', [10, 0], [20, 0], [2, 'LINE'], [70, 0], [370, 25], [91, 1], [92, 2], [72, 0], [73, 1], [93, 4], ...square(2), [97, 0], ...pattern)] }),
    );
    expect(feature.getGeometry()!.getType()).toBe('MultiLineString');
    // horizontal lines every 2 units, through y = 0.5
    expect((feature.getGeometry() as MultiLineString).getCoordinates()).toEqual([[[-2, -1.5], [2, -1.5]], [[-2, 0.5], [2, 0.5]]]);
    expect(properties(feature)).toEqual({ layer: '0', color: [0, 0, 0], entity: 'HATCH', hatch: 'lines', hatchPattern: 'LINE', lineWidth: 0.25 });
  });

  it('makes multi-line features for leaders, which are not hatches', () => {
    const [line, arrow] = dxfToFeatures(dxf({ entities: [entity('LEADER', [71, 1], [10, 0], [20, 0], [10, 5], [20, 0])] }));
    expect(line.getGeometry()!.getType()).toBe('MultiLineString');
    expect(line.get('hatch')).toBeUndefined();
    expect(arrow.getGeometry()!.getType()).toBe('Polygon');
    expect(arrow.get('hatch')).toBe('solid');
  });

  it('passes the label of a point on', () => {
    const [labelled, plain] = dxfToFeatures(
      dxf({ entities: [entity('POINT', [10, 1], [20, 2], [1001, 'GEO'], [1000, '1024']), entity('POINT', [10, 3], [20, 4])] }),
    );
    expect(labelled.get('pointLabel')).toBe('1024');
    expect('pointLabel' in plain.getProperties()).toBe(false);
  });

  it('makes a filled polygon for a polyline of variable width', () => {
    const [feature] = dxfToFeatures(dxf({ entities: [entity('LWPOLYLINE', [10, 0], [20, 0], [40, 2], [41, 0], [10, 10], [20, 0])] }));
    expect(feature.getGeometry()!.getType()).toBe('Polygon');
    expect((feature.getGeometry() as Polygon).getArea()).toBeCloseTo(10);
    expect(feature.get('hatch')).toBe('solid');
    expect(feature.get('strokeWidth')).toBeUndefined();
  });

  it('keeps the drawing order', () => {
    const features = dxfToFeatures(dxf({ entities: [entity('POINT', [10, 1], [20, 0]), entity('POINT', [10, 2], [20, 0]), entity('POINT', [10, 3], [20, 0])] }));
    expect(features.map((feature) => (feature.getGeometry() as Point).getCoordinates()[0])).toEqual([1, 2, 3]);
  });

  it('passes parse options on', () => {
    const [feature] = dxfToFeatures(dxf({ entities: [entity('POINT', [10, 3], [20, 4])] }), { swapXY: true });
    expect((feature.getGeometry() as Point).getCoordinates()).toEqual([4, 3]);
  });
});

describe('hidden layers', () => {
  const text = dxf({
    layers: [layer('SHOWN', [62, 1]), layer('OFF', [62, -3]), layer('FROZEN', [62, 3], [70, 1]), layer('Defpoints', [62, 7])],
    entities: ['SHOWN', 'OFF', 'FROZEN', 'Defpoints', 'UNLISTED', 'DEFPOINTS'].map((name, index) => entity('POINT', [8, name], [10, index], [20, 0])),
  });

  it('leaves out objects of layers that the drawing does not show', () => {
    const features = dxfToFeatures(text);
    expect(features.map((feature) => feature.get('layer'))).toEqual(['SHOWN', 'UNLISTED']);
    expect(drawingToFeatures(parseDxf(text)).map((feature) => feature.get('layer'))).toEqual(['SHOWN', 'UNLISTED']);
  });

  it('keeps them on request, for a style that hides them', () => {
    const features = dxfToFeatures(text, { includeHiddenLayers: true });
    // layer names are not case-sensitive: the last point is on the `Defpoints` layer of the table
    expect(features.map((feature) => feature.get('layer'))).toEqual(['SHOWN', 'OFF', 'FROZEN', 'Defpoints', 'UNLISTED', 'Defpoints']);
  });

  it('leaves out the definition points of a dimension', () => {
    const features = dxfToFeatures(
      dxf({
        blocks: { '*D1': [entity('LINE', [8, '0'], [10, 0], [20, 0], [11, 0], [21, 10]), entity('POINT', [8, 'Defpoints'], [10, 0], [20, 0])] },
        entities: [entity('DIMENSION', [8, 'DIMS'], [2, '*D1'], [10, 0], [20, 0])],
      }),
    );
    expect(features.map((feature) => feature.get('entity'))).toEqual(['LINE']);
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

  it('transforms multi-line features and rescales their width', () => {
    const metresPerDegree = fromLonLat([1, 0])[0];
    // an architectural tick of size 0.01° at the equator: a stroke 0.15 of that wide
    const tick = dxf({
      blockRecords: [entity('BLOCK_RECORD', [5, '4C'], [2, '_ArchTick'])],
      dimStyles: [entity('DIMSTYLE', [2, 'STANDARD'], [40, 1], [41, 0.01], [341, '4C'])],
      entities: [entity('LEADER', [71, 1], [10, 18], [20, 0], [10, 18.1], [20, 0])],
    });
    const [line, arrow] = dxfToFeatures(tick, { dataProjection: 'EPSG:4326', featureProjection: 'EPSG:3857' });
    const [[start, end]] = (line.getGeometry() as MultiLineString).getCoordinates();
    expect(start[0]).toBeCloseTo(fromLonLat([18, 0])[0], 3);
    expect(end[0]).toBeCloseTo(fromLonLat([18.1, 0])[0], 3);
    expect(arrow.getGeometry()!.getType()).toBe('MultiLineString');
    expect((arrow.get('strokeWidth') as number) / (0.0015 * metresPerDegree)).toBeCloseTo(1, 3);
  });

  it('leaves coordinates alone unless both projections are given', () => {
    for (const options of [{}, { dataProjection: 'EPSG:4326' }, { featureProjection: 'EPSG:3857' }, { dataProjection: 'EPSG:3857', featureProjection: 'EPSG:3857' }]) {
      const [line] = dxfToFeatures(text, options);
      expect((line.getGeometry() as LineString).getCoordinates()).toEqual([[18, 60], [18.01, 60]]);
      expect(line.get('lineDash')).toEqual([0.002, 0.001]);
    }
  });

  it('transforms geometries to the projection of the map', () => {
    const [line] = dxfToFeatures(text, { dataProjection: 'EPSG:4326', featureProjection: 'EPSG:3857' });
    const [start, end] = (line.getGeometry() as LineString).getCoordinates();
    const expected = [fromLonLat([18, 60]), fromLonLat([18.01, 60])];
    expect(start[0]).toBeCloseTo(expected[0][0], 3);
    expect(start[1]).toBeCloseTo(expected[0][1], 3);
    expect(end[0]).toBeCloseTo(expected[1][0], 3);
  });

  it('rescales lengths stored in properties', () => {
    const metresPerDegree = fromLonLat([1, 0])[0];
    const [line, , equatorText, wide] = dxfToFeatures(text, { dataProjection: 'EPSG:4326', featureProjection: 'EPSG:3857' });
    const dash = line.get('lineDash') as number[];
    expect(dash[0] / (0.002 * metresPerDegree)).toBeCloseTo(1, 4);
    expect(dash[1] / (0.001 * metresPerDegree)).toBeCloseTo(1, 4);
    expect((wide.get('strokeWidth') as number) / (0.001 * metresPerDegree)).toBeCloseTo(1, 4);
    // along the diagonal both axes of the projection contribute equally at the equator
    expect((equatorText.get('textHeight') as number) / (0.001 * metresPerDegree)).toBeCloseTo(1, 3);
  });

  it('turns texts with the projection', () => {
    const [, northText, equatorText] = dxfToFeatures(text, { dataProjection: 'EPSG:4326', featureProjection: 'EPSG:3857' });
    expect(equatorText.get('textRotation')).toBeCloseTo(45, 3);
    // Mercator stretches north-south by 1 / cos(latitude): the diagonal gets steeper
    expect(northText.get('textRotation')).toBeCloseTo((Math.atan(2) * 180) / Math.PI, 2);
  });

  it('reports projections that OpenLayers does not know', () => {
    try {
      dxfToFeatures(text, { dataProjection: 'EPSG:2177', featureProjection: 'EPSG:3857', locale: 'en' });
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(DxfError);
      expect((error as DxfError).key).toBe('error.unknownProjection');
      expect((error as DxfError).message).toBe('Unknown coordinate reference system: EPSG:2177.');
    }
    expect(() => dxfToFeatures(text, { dataProjection: 'EPSG:4326', featureProjection: 'EPSG:0000' })).toThrowError('EPSG:0000');
  });

  it('converts an already parsed drawing', () => {
    const drawing = parseDxf(text);
    expect(drawingToFeatures(drawing)).toHaveLength(4);
    expect(drawingToFeatures(drawing, { dataProjection: 'EPSG:4326', featureProjection: 'EPSG:3857' })).toHaveLength(4);
    // the drawing itself is not modified by the transformation
    expect(drawing.shapes[0]).toMatchObject({ points: [[18, 60], [18.01, 60]], lineDash: [0.002, 0.001] });
  });
});
