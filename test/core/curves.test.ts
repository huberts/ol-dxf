import { describe, expect, it } from 'vitest';

import { parseDxf } from 'ol-dxf';
import type { DxfLines, DxfPoint, DxfPolygon, DxfPolyline, DxfShape, ParseOptions } from 'ol-dxf';
import { dxf, entity, lineType, rounded } from '../helpers/dxf.js';
import type { Group } from '../helpers/dxf.js';

function only<T extends DxfShape>(entities: Group[][], options?: ParseOptions): T {
  const shapes = parseDxf(dxf({ entities }), options).shapes;
  expect(shapes).toHaveLength(1);
  return shapes[0] as T;
}

/** Area of a ring by the shoelace formula; the sign is dropped. */
function area(ring: number[][]): number {
  let sum = 0;
  for (let k = 0; k + 1 < ring.length; k++) sum += ring[k][0] * ring[k + 1][1] - ring[k + 1][0] * ring[k][1];
  return Math.abs(sum / 2);
}

describe('ellipses', () => {
  const ellipse = (...groups: Group[]) => entity('ELLIPSE', [10, 0], [20, 0], [11, 2], [21, 0], [40, 0.5], ...groups);

  it('reads a full ellipse as a closed polyline', () => {
    const shape = only<DxfPolyline>([ellipse([41, 0], [42, 2 * Math.PI])], { circleSegments: 16 });
    expect(shape).toMatchObject({ type: 'polyline', closed: true, entity: 'ELLIPSE' });
    expect(shape.points).toHaveLength(16);
    expect(rounded([shape.points[0]])).toEqual([[2, 0]]);
    for (const [x, y] of shape.points) expect((x * x) / 4 + y * y).toBeCloseTo(1);
  });

  it('takes a file that rounds 2π for a full ellipse too', () => {
    expect(only<DxfPolyline>([ellipse([41, 0], [42, 6.2831853])]).closed).toBe(true);
    expect(only<DxfPolyline>([ellipse()]).closed).toBe(true);
  });

  it('reads an elliptic arc from its start parameter to its end parameter', () => {
    const shape = only<DxfPolyline>([ellipse([41, 0], [42, Math.PI / 2])], { circleSegments: 8 });
    expect(shape.closed).toBe(false);
    // half-axes 2 and 1, parameters 0, π/4 and π/2
    expect(rounded(shape.points)).toEqual(rounded([[2, 0], [Math.SQRT2, Math.SQRT1_2], [0, 1]]));
  });

  it('puts the minor axis on the other side for a downward extrusion', () => {
    const down = only<DxfPolyline>([ellipse([41, 0], [42, Math.PI / 2], [230, -1])]);
    expect(rounded([down.points[down.points.length - 1]])).toEqual([[0, -1]]);
  });

  it('follows a rotated major axis', () => {
    const shape = only<DxfPolyline>([entity('ELLIPSE', [10, 10], [20, 10], [11, 0], [21, 3], [40, 1 / 3], [41, 0], [42, Math.PI])]);
    expect(rounded([shape.points[0], shape.points[shape.points.length - 1]])).toEqual([[10, 13], [10, 7]]);
    // the minor axis lies 90° counter-clockwise from the major one: towards -X
    expect(Math.min(...shape.points.map(([x]) => x))).toBeCloseTo(9);
  });
});

describe('splines', () => {
  it('evaluates a spline from its knots and control points', () => {
    const shape = only<DxfPolyline>([
      entity('SPLINE', [70, 8], [71, 2], [72, 6], [73, 3], [74, 0], [40, 0], [40, 0], [40, 0], [40, 1], [40, 1], [40, 1], [10, 0], [20, 0], [10, 1], [20, 2], [10, 2], [20, 0]),
    ]);
    expect(shape).toMatchObject({ type: 'polyline', closed: false, entity: 'SPLINE' });
    expect(shape.points[0]).toEqual([0, 0]);
    expect(shape.points[shape.points.length - 1]).toEqual([2, 0]);
    // a quadratic Bézier curve: y = x·(2 - x)
    for (const [x, y] of shape.points) expect(y).toBeCloseTo(x * (2 - x));
    expect(shape.points.length).toBe(3 * 8 + 1);
  });

  it('weighs the control points of a rational spline', () => {
    // a quarter of the unit circle as a rational quadratic curve
    const shape = only<DxfPolyline>([
      entity('SPLINE', [70, 12], [71, 2], [72, 6], [73, 3], [40, 0], [40, 0], [40, 0], [40, 1], [40, 1], [40, 1], [41, 1], [41, Math.SQRT1_2], [41, 1], [10, 1], [20, 0], [10, 1], [20, 1], [10, 0], [20, 1]),
    ]);
    for (const [x, y] of shape.points) expect(Math.hypot(x, y)).toBeCloseTo(1);
  });

  it('draws a spline stored only as fit points through them', () => {
    const shape = only<DxfPolyline>([entity('SPLINE', [70, 8], [71, 3], [72, 0], [73, 0], [74, 3], [11, 0], [21, 0], [11, 1], [21, 1], [11, 2], [21, 0])]);
    expect(shape.points).toEqual([[0, 0], [1, 1], [2, 0]]);
  });

  it('falls back to the control polygon when the knots do not match', () => {
    const shape = only<DxfPolyline>([entity('SPLINE', [71, 3], [40, 0], [40, 1], [10, 0], [20, 0], [10, 1], [20, 2], [10, 2], [20, 0], [10, 3], [20, 2])]);
    expect(shape.points).toEqual([[0, 0], [1, 2], [2, 0], [3, 2]]);
  });

  it('skips a spline without points', () => {
    const drawing = parseDxf(dxf({ entities: [entity('SPLINE', [70, 8], [71, 3])] }));
    expect(drawing.shapes).toEqual([]);
    expect(drawing.warnings.map((warning) => warning.key)).toEqual(['warning.noDrawableEntities']);
  });
});

describe('3D faces', () => {
  const corners = (points: number[][]): Group[] => points.flatMap(([x, y], k): Group[] => [[10 + k, x], [20 + k, y]]);

  it('reads the visible edges of a face as lines', () => {
    const shape = only<DxfLines>([entity('3DFACE', [70, 2], ...corners([[0, 0], [1, 0], [1, 1], [0, 1]]))]);
    expect(shape).toMatchObject({ type: 'lines', entity: '3DFACE' });
    expect(shape.hatch).toBeUndefined();
    expect(shape.lines).toEqual([[[0, 0], [1, 0]], [[1, 1], [0, 1]], [[0, 1], [0, 0]]]);
  });

  it('draws a triangle with three edges', () => {
    const shape = only<DxfLines>([entity('3DFACE', ...corners([[0, 0], [2, 0], [1, 1], [1, 1]]))]);
    expect(shape.lines).toEqual([[[0, 0], [2, 0]], [[2, 0], [1, 1]], [[1, 1], [0, 0]]]);
  });

  it('skips a face whose edges are all invisible', () => {
    expect(parseDxf(dxf({ entities: [entity('3DFACE', [70, 15], ...corners([[0, 0], [1, 0], [1, 1], [0, 1]]))] })).shapes).toEqual([]);
  });

  it('swaps the axes and counts into the extent', () => {
    const drawing = parseDxf(dxf({ entities: [entity('3DFACE', ...corners([[0, 0], [4, 0], [4, 1], [0, 1]]))] }), { swapXY: true });
    expect(drawing.extent).toEqual([0, 0, 1, 4]);
    expect((drawing.shapes[0] as DxfLines).lines[0]).toEqual([[0, 0], [0, 4]]);
  });
});

describe('polyline widths', () => {
  it('draws a lightweight polyline of varying width as a filled outline', () => {
    const shape = only<DxfPolygon>([entity('LWPOLYLINE', [90, 2], [70, 0], [10, 0], [20, 0], [40, 2], [41, 0], [10, 10], [20, 0])]);
    expect(shape).toMatchObject({ type: 'polygon', fill: 'solid', entity: 'LWPOLYLINE' });
    expect(shape.polygons).toHaveLength(1);
    // a triangle 2 wide and 10 long
    expect(rounded(shape.polygons[0][0])).toEqual([[0, 1], [10, 0], [10, 0], [0, -1], [0, 1]]);
    expect(area(shape.polygons[0][0])).toBeCloseTo(10);
  });

  it('keeps a polyline whose segments share one width as a wide line', () => {
    // the widths of the last vertex of an open polyline describe no segment
    const shape = only<DxfPolyline>([entity('LWPOLYLINE', [90, 2], [70, 0], [10, 0], [20, 0], [40, 0.5], [41, 0.5], [10, 10], [20, 0], [40, 3], [41, 3])]);
    expect(shape).toMatchObject({ type: 'polyline', width: 0.5, points: [[0, 0], [10, 0]] });
  });

  it('gives vertices without widths the constant width of the polyline', () => {
    const constant = only<DxfPolyline>([entity('LWPOLYLINE', [90, 2], [70, 0], [43, 0.4], [10, 0], [20, 0], [10, 10], [20, 0])]);
    expect(constant).toMatchObject({ type: 'polyline', width: 0.4 });
    const thin = only<DxfPolyline>([entity('LWPOLYLINE', [90, 2], [70, 0], [10, 0], [20, 0], [10, 10], [20, 0])]);
    expect(thin.width).toBeUndefined();
  });

  it('takes the default widths of a 2D polyline for vertices without their own', () => {
    const shape = only<DxfPolygon>([
      entity('POLYLINE', [66, 1], [70, 0], [40, 1], [41, 1]),
      entity('VERTEX', [10, 0], [20, 0]),
      entity('VERTEX', [10, 5], [20, 0], [40, 1], [41, 0]),
      entity('VERTEX', [10, 9], [20, 0]),
      entity('SEQEND'),
    ]);
    expect(shape.type).toBe('polygon');
    // a bar 1 x 5 and a triangle 1 wide and 4 long
    expect(area(shape.polygons[0][0])).toBeCloseTo(5 + 2);
  });

  it('joins the edges of a bend in a sharp corner', () => {
    // an L of width 2 whose second arm narrows to 0: its edges run from (9, 0) and (11, 0) to (10, 10)
    const shape = only<DxfPolygon>([entity('LWPOLYLINE', [90, 3], [70, 0], [10, 0], [20, 0], [40, 2], [41, 2], [10, 10], [20, 0], [40, 2], [41, 0], [10, 10], [20, 10])]);
    const ring = rounded(shape.polygons[0][0]);
    // the inner edges meet inside the bend, the outer ones are extended to a corner
    expect(ring).toContainEqual([9.1, 1]);
    expect(ring).toContainEqual([11.1, -1]);
    expect(ring).not.toContainEqual([10, 1]);
  });

  it('follows a bulge with the outline', () => {
    // a half circle of radius 1 around the origin, 0.4 wide at the start and 0 at the end
    const shape = only<DxfPolygon>([entity('LWPOLYLINE', [90, 2], [70, 0], [10, 1], [20, 0], [42, 1], [40, 0.4], [41, 0], [10, -1], [20, 0])]);
    for (const [x, y] of shape.polygons[0][0]) {
      expect(Math.hypot(x, y)).toBeGreaterThan(0.79);
      expect(Math.hypot(x, y)).toBeLessThan(1.21);
    }
  });

  it('scales the outline with the block it is in', () => {
    const drawing = parseDxf(
      dxf({
        blocks: { ARROW: [entity('LWPOLYLINE', [90, 2], [70, 0], [10, 0], [20, 0], [40, 2], [41, 0], [10, 10], [20, 0])] },
        entities: [entity('INSERT', [2, 'ARROW'], [10, 100], [20, 0], [41, 2], [42, 2])],
      }),
    );
    expect(rounded((drawing.shapes[0] as DxfPolygon).polygons[0][0])).toEqual([[100, 2], [120, 0], [120, 0], [100, -2], [100, 2]]);
  });

  it('keeps the line type of a wide line', () => {
    const drawing = parseDxf(
      dxf({ lineTypes: [lineType('DASHED', [2, -1])], entities: [entity('LWPOLYLINE', [6, 'DASHED'], [43, 0.4], [10, 0], [20, 0], [10, 10], [20, 0])] }),
    );
    expect(drawing.shapes[0]).toMatchObject({ type: 'polyline', width: 0.4, lineDash: [2, 1] });
  });
});

describe('point labels', () => {
  it('labels a point with the first text of its extended data', () => {
    const shape = only<DxfPoint>([
      entity('POINT', [8, 'OSNOWA'], [10, 1], [20, 2], [1001, 'ACAD'], [1000, 'DSTYLE'], [1001, 'GEOINFO'], [1000, ' '], [1000, '12.345'], [1000, 'opis']),
    ]);
    expect(shape.label).toBe('12.345');
  });

  it('leaves a point without extended data unlabelled', () => {
    const shape = only<DxfPoint>([entity('POINT', [10, 1], [20, 2])]);
    expect('label' in shape).toBe(false);
  });

  it('does not take the style overrides of ACAD for a label', () => {
    const shape = only<DxfPoint>([entity('POINT', [10, 1], [20, 2], [1001, 'ACAD'], [1000, 'DSTYLE'])]);
    expect(shape.label).toBeUndefined();
  });
});
