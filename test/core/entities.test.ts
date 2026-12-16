import { describe, expect, it } from 'vitest';

import { parseDxf } from 'ol-dxf';
import type { DxfPolygon, DxfPolyline, DxfShape, DxfText, ParseOptions } from 'ol-dxf';
import { dxf, entity, rounded } from '../helpers/dxf.js';
import type { Group } from '../helpers/dxf.js';

function shapesOf(entities: Group[][], options?: ParseOptions): DxfShape[] {
  return parseDxf(dxf({ entities }), options).shapes;
}

function only<T extends DxfShape>(entities: Group[][], options?: ParseOptions): T {
  const shapes = shapesOf(entities, options);
  expect(shapes).toHaveLength(1);
  return shapes[0] as T;
}

describe('points and lines', () => {
  it('reads a POINT', () => {
    const shape = only([entity('POINT', [5, '2A'], [8, 'SURVEY'], [10, 12.5], [20, -3], [30, 99])]);
    expect(shape).toMatchObject({ type: 'point', position: [12.5, -3], layer: 'SURVEY', entity: 'POINT', handle: '2A' });
  });

  it('reads a LINE', () => {
    const shape = only<DxfPolyline>([entity('LINE', [10, 1], [20, 2], [11, 3], [21, 4])]);
    expect(shape).toMatchObject({ type: 'polyline', points: [[1, 2], [3, 4]], closed: false, layer: '0' });
  });

  it('reads a CIRCLE as a closed polyline', () => {
    const shape = only<DxfPolyline>([entity('CIRCLE', [10, 10], [20, 20], [40, 5])], { circleSegments: 16 });
    expect(shape.closed).toBe(true);
    expect(shape.points).toHaveLength(16);
    for (const [x, y] of shape.points) expect(Math.hypot(x - 10, y - 20)).toBeCloseTo(5);
  });

  it('reads an ARC counter-clockwise from its start angle to its end angle', () => {
    const shape = only<DxfPolyline>([entity('ARC', [10, 0], [20, 0], [40, 2], [50, 270], [51, 90])], { circleSegments: 8 });
    expect(shape.closed).toBe(false);
    expect(rounded(shape.points)).toEqual(rounded([[0, -2], [Math.SQRT2, -Math.SQRT2], [2, 0], [Math.SQRT2, Math.SQRT2], [0, 2]]));
  });

  it('uses finer segments by default', () => {
    expect(only<DxfPolyline>([entity('CIRCLE', [10, 0], [20, 0], [40, 1])]).points).toHaveLength(72);
  });
});

describe('polylines', () => {
  it('reads an LWPOLYLINE', () => {
    const shape = only<DxfPolyline>([entity('LWPOLYLINE', [90, 3], [70, 0], [10, 0], [20, 0], [10, 5], [20, 0], [10, 5], [20, 5])]);
    expect(shape).toMatchObject({ points: [[0, 0], [5, 0], [5, 5]], closed: false });
    expect(shape.width).toBeUndefined();
  });

  it('marks a closed LWPOLYLINE without repeating its first point', () => {
    const shape = only<DxfPolyline>([entity('LWPOLYLINE', [70, 1], [10, 0], [20, 0], [10, 5], [20, 0], [10, 5], [20, 5])]);
    expect(shape.closed).toBe(true);
    expect(shape.points).toHaveLength(3);
  });

  it('gives each bulge to the vertex it follows', () => {
    const shape = only<DxfPolyline>(
      [entity('LWPOLYLINE', [70, 0], [10, 0], [20, 0], [10, 2], [20, 0], [42, 1], [10, 4], [20, 0])],
      { circleSegments: 8 },
    );
    expect(rounded(shape.points)).toEqual(
      rounded([[0, 0], [2, 0], [3 - Math.SQRT1_2, -Math.SQRT1_2], [3, -1], [3 + Math.SQRT1_2, -Math.SQRT1_2], [4, 0]]),
    );
  });

  it('keeps a constant width', () => {
    const shape = only<DxfPolyline>([entity('LWPOLYLINE', [70, 0], [43, 0.4], [10, 0], [20, 0], [10, 5], [20, 0])]);
    expect(shape.width).toBe(0.4);
  });

  it('reads an old-style POLYLINE with its vertices', () => {
    const shapes = shapesOf([
      entity('POLYLINE', [8, 'ROADS'], [66, 1], [70, 1]),
      entity('VERTEX', [8, 'ROADS'], [10, 0], [20, 0]),
      entity('VERTEX', [8, 'ROADS'], [10, 4], [20, 0]),
      entity('VERTEX', [8, 'ROADS'], [10, 4], [20, 3]),
      entity('SEQEND'),
      entity('POINT', [10, 9], [20, 9]),
    ]);
    expect(shapes).toHaveLength(2);
    expect(shapes[0]).toMatchObject({ type: 'polyline', entity: 'POLYLINE', layer: 'ROADS', closed: true, points: [[0, 0], [4, 0], [4, 3]] });
    expect(shapes[1].type).toBe('point');
  });

  it('skips control points of spline-fit polylines and warns about meshes', () => {
    const fitted = only<DxfPolyline>([
      entity('POLYLINE', [70, 4]),
      entity('VERTEX', [10, 0], [20, 0]),
      entity('VERTEX', [10, 1], [20, 5], [70, 16]),
      entity('VERTEX', [10, 2], [20, 0]),
      entity('SEQEND'),
    ]);
    expect(fitted.points).toEqual([[0, 0], [2, 0]]);

    const mesh = parseDxf(dxf({ entities: [entity('POLYLINE', [70, 64]), entity('VERTEX', [10, 0], [20, 0], [70, 192]), entity('SEQEND')] }));
    expect(mesh.shapes).toEqual([]);
    expect(mesh.warnings[0]).toMatchObject({ key: 'warning.unsupportedEntity', params: { type: 'POLYLINE (mesh)', count: 1 } });
  });

  it('drops polylines with fewer than two points', () => {
    expect(shapesOf([entity('LWPOLYLINE', [70, 0], [10, 1], [20, 1])])).toEqual([]);
  });
});

describe('texts', () => {
  it('anchors a plain TEXT at its insertion point', () => {
    const shape = only<DxfText>([entity('TEXT', [10, 5], [20, 6], [40, 2.5], [1, 'Hello'], [50, 30])]);
    expect(shape).toMatchObject({ type: 'text', position: [5, 6], text: 'Hello', height: 2.5, rotation: 30, align: 'left', baseline: 'alphabetic' });
  });

  it('anchors an aligned TEXT at its alignment point', () => {
    const centred = only<DxfText>([entity('TEXT', [10, 5], [20, 6], [40, 1], [1, 'x'], [72, 1], [11, 8], [21, 9], [73, 2])]);
    expect(centred).toMatchObject({ position: [8, 9], align: 'center', baseline: 'middle' });
    const right = only<DxfText>([entity('TEXT', [10, 5], [20, 6], [40, 1], [1, 'x'], [72, 2], [11, 8], [21, 9])]);
    expect(right).toMatchObject({ position: [8, 9], align: 'right', baseline: 'alphabetic' });
    const top = only<DxfText>([entity('TEXT', [10, 5], [20, 6], [40, 1], [1, 'x'], [11, 8], [21, 9], [73, 3])]);
    expect(top).toMatchObject({ position: [8, 9], align: 'left', baseline: 'top' });
  });

  it('centres a "middle" TEXT in both directions', () => {
    const shape = only<DxfText>([entity('TEXT', [10, 5], [20, 6], [40, 1], [1, 'x'], [72, 4], [11, 8], [21, 9])]);
    expect(shape).toMatchObject({ position: [8, 9], align: 'center', baseline: 'middle' });
  });

  it('runs "aligned" and "fit" TEXT from the first point towards the second', () => {
    const shape = only<DxfText>([entity('TEXT', [10, 0], [20, 0], [40, 1], [1, 'x'], [72, 5], [11, 3], [21, 3])]);
    expect(shape).toMatchObject({ position: [0, 0], align: 'left', baseline: 'alphabetic' });
    expect(shape.rotation).toBeCloseTo(45);
  });

  it('keeps significant spaces and skips blank texts', () => {
    expect(only<DxfText>([entity('TEXT', [10, 0], [20, 0], [40, 1], [1, ' a b '])]).text).toBe(' a b ');
    expect(shapesOf([entity('TEXT', [10, 0], [20, 0], [40, 1], [1, '   '])])).toEqual([]);
  });

  it('decodes special characters of a TEXT', () => {
    expect(only<DxfText>([entity('TEXT', [10, 0], [20, 0], [40, 1], [1, '%%c50 \\U+0141'])]).text).toBe('Ø50 Ł');
  });

  it('reads an MTEXT: joined chunks, attachment point and direction', () => {
    const shape = only<DxfText>([
      entity('MTEXT', [10, 1], [20, 2], [40, 3], [71, 5], [3, '{\\fArial;first '], [3, 'line}\\P'], [1, 'second'], [11, 0], [21, 1]),
    ]);
    expect(shape).toMatchObject({ position: [1, 2], text: 'first line\nsecond', height: 3, align: 'center', baseline: 'middle' });
    expect(shape.rotation).toBeCloseTo(90);
  });

  it('reads the rotation of an MTEXT in degrees and anchors it at the top left by default', () => {
    const shape = only<DxfText>([entity('MTEXT', [10, 0], [20, 0], [40, 1], [1, 'x'], [50, 45])]);
    expect(shape).toMatchObject({ rotation: 45, align: 'left', baseline: 'top' });
  });
});

describe('fills', () => {
  it('reads a SOLID with its swapped corners', () => {
    const shape = only<DxfPolygon>([entity('SOLID', [10, 0], [20, 0], [11, 2], [21, 0], [12, 0], [22, 2], [13, 2], [23, 2])]);
    expect(shape).toMatchObject({ type: 'polygon', fill: 'solid' });
    expect(shape.polygons).toEqual([[[[0, 0], [2, 0], [2, 2], [0, 2], [0, 0]]]]);
  });

  it('reads a triangular SOLID', () => {
    const shape = only<DxfPolygon>([entity('SOLID', [10, 0], [20, 0], [11, 2], [21, 0], [12, 1], [22, 2], [13, 1], [23, 2])]);
    expect(shape.polygons).toEqual([[[[0, 0], [2, 0], [1, 2], [0, 0]]]]);
  });
});

describe('object coordinate systems', () => {
  it('mirrors entities extruded along -Z, as CAD programs store mirrored objects', () => {
    const arc = only<DxfPolyline>(
      [entity('ARC', [10, -10], [20, 0], [40, 2], [50, 0], [51, 90], [210, 0], [220, 0], [230, -1])],
      { circleSegments: 8 },
    );
    expect(rounded(arc.points)).toEqual(rounded([[8, 0], [10 - Math.SQRT2, Math.SQRT2], [10, 2]]));
  });

  it('keeps mirrored texts readable', () => {
    const shape = only<DxfText>([entity('TEXT', [10, -5], [20, 0], [40, 1], [1, 'x'], [230, -1])]);
    expect(shape.position).toEqual([5, 0]);
    expect(shape.rotation).toBeCloseTo(0);
    expect(shape.align).toBe('right');
  });

  it('leaves lines in world coordinates', () => {
    const line = only<DxfPolyline>([entity('LINE', [10, 1], [20, 2], [11, 3], [21, 4], [230, -1])]);
    expect(line.points).toEqual([[1, 2], [3, 4]]);
  });
});

describe('what is skipped', () => {
  it('warns once per unsupported type, with a count', () => {
    const drawing = parseDxf(
      dxf({ entities: [entity('SPLINE'), entity('ELLIPSE'), entity('SPLINE'), entity('POINT', [10, 0], [20, 0])] }),
      { locale: 'en' },
    );
    expect(drawing.shapes).toHaveLength(1);
    expect(drawing.warnings.map(({ key, params }) => ({ key, params }))).toEqual([
      { key: 'warning.unsupportedEntity', params: { type: 'SPLINE', count: 2 } },
      { key: 'warning.unsupportedEntity', params: { type: 'ELLIPSE', count: 1 } },
    ]);
    expect(drawing.warnings[0].message).toBe('Skipped unsupported objects of type SPLINE (count: 2).');
  });

  it('ignores paper space and viewports without a warning', () => {
    const drawing = parseDxf(
      dxf({ entities: [entity('VIEWPORT', [67, 1]), entity('LINE', [67, 1], [10, 0], [20, 0], [11, 1], [21, 1]), entity('SPLINE', [67, 1])] }),
    );
    expect(drawing.shapes).toEqual([]);
    expect(drawing.warnings.map((warning) => warning.key)).toEqual(['warning.noDrawableEntities']);
  });
});

describe('options', () => {
  it('computes the extent of the drawing', () => {
    const drawing = parseDxf(dxf({ entities: [entity('LINE', [10, -1], [20, 2], [11, 5], [21, -4]), entity('POINT', [10, 9], [20, 0])] }));
    expect(drawing.extent).toEqual([-1, -4, 9, 2]);
  });

  it('swaps axes for drawings with northing in X', () => {
    const drawing = parseDxf(
      dxf({
        entities: [
          entity('LINE', [10, 1], [20, 2], [11, 3], [21, 4]),
          entity('TEXT', [10, 5], [20, 6], [40, 1], [1, 'x'], [50, 30]),
          entity('SOLID', [10, 0], [20, 0], [11, 2], [21, 0], [12, 0], [22, 1], [13, 2], [23, 1]),
        ],
      }),
      { swapXY: true },
    );
    const [line, text, solid] = drawing.shapes as [DxfPolyline, DxfText, DxfPolygon];
    expect(line.points).toEqual([[2, 1], [4, 3]]);
    expect(text.position).toEqual([6, 5]);
    // an angle from the X axis becomes the same angle from the Y axis
    expect(text.rotation).toBe(60);
    expect(solid.polygons[0][0]).toEqual([[0, 0], [0, 2], [1, 2], [1, 0], [0, 0]]);
    expect(drawing.extent).toEqual([0, 0, 6, 5]);
  });
});
