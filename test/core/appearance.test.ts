import { describe, expect, it } from 'vitest';

import { parseDxf } from 'ol-dxf';
import type { DxfPolygon } from 'ol-dxf';
import { dxf, entity, layer, lineType, rounded } from '../helpers/dxf.js';
import type { Group } from '../helpers/dxf.js';

const line = (...groups: Group[]) => entity('LINE', ...groups, [10, 0], [20, 0], [11, 1], [21, 1]);

describe('layers', () => {
  it('lists the layers of the drawing with their look and number of shapes', () => {
    const drawing = parseDxf(
      dxf({
        lineTypes: [lineType('DASHED', [2, -1])],
        layers: [layer('0', [62, 7], [6, 'CONTINUOUS'], [370, -3]), layer('Pipes', [62, 5], [6, 'Dashed'], [370, 35])],
        entities: [line([8, 'Pipes']), line([8, 'Pipes'])],
      }),
    );
    expect(drawing.layers).toEqual([
      { name: '0', color: [0, 0, 0], lineType: 'CONTINUOUS', visible: true, shapeCount: 0 },
      { name: 'Pipes', color: [0, 0, 255], lineType: 'DASHED', lineWeight: 0.35, visible: true, shapeCount: 2 },
    ]);
  });

  it('marks layers that are off, frozen or hold definition points as not visible', () => {
    const drawing = parseDxf(
      dxf({
        layers: [layer('OFF', [62, -3]), layer('FROZEN', [62, 3], [70, 1]), layer('Defpoints', [62, 7]), layer('LOCKED', [62, 3], [70, 4])],
        entities: [line([8, 'OFF'])],
      }),
    );
    expect(drawing.layers.map(({ name, visible }) => [name, visible])).toEqual([
      ['OFF', false],
      ['FROZEN', false],
      ['Defpoints', false],
      ['LOCKED', true],
    ]);
    // the colour of a layer that is off is still its colour, and its objects are still converted
    expect(drawing.layers[0].color).toEqual([0, 255, 0]);
    expect(drawing.shapes[0]).toMatchObject({ layer: 'OFF', color: [0, 255, 0] });
  });

  it('adds layers that objects use but the table does not define', () => {
    const drawing = parseDxf(dxf({ entities: [line([8, 'UNDECLARED'])] }));
    expect(drawing.layers).toEqual([{ name: 'UNDECLARED', color: [0, 0, 0], lineType: 'CONTINUOUS', visible: true, shapeCount: 1 }]);
  });

  it('matches layer names whatever their case', () => {
    const drawing = parseDxf(dxf({ layers: [layer('Walls', [62, 1])], entities: [line([8, 'WALLS'])] }));
    expect(drawing.layers).toHaveLength(1);
    expect(drawing.shapes[0]).toMatchObject({ layer: 'Walls', color: [255, 0, 0] });
  });
});

describe('colours', () => {
  const layers = [layer('A', [62, 3])];

  it('takes the colour of the layer by default', () => {
    expect(parseDxf(dxf({ layers, entities: [line([8, 'A'])] })).shapes[0].color).toEqual([0, 255, 0]);
    expect(parseDxf(dxf({ layers, entities: [line([8, 'A'], [62, 256])] })).shapes[0].color).toEqual([0, 255, 0]);
  });

  it('prefers the colour index of the entity and, above that, its true colour', () => {
    expect(parseDxf(dxf({ layers, entities: [line([8, 'A'], [62, 1])] })).shapes[0].color).toEqual([255, 0, 0]);
    expect(parseDxf(dxf({ layers, entities: [line([8, 'A'], [62, 1], [420, 0x102030])] })).shapes[0].color).toEqual([16, 32, 48]);
  });

  it('reads true colours of layers', () => {
    const drawing = parseDxf(dxf({ layers: [layer('A', [62, 3], [420, 0xff8000])], entities: [line([8, 'A'])] }));
    expect(drawing.shapes[0].color).toEqual([255, 128, 0]);
  });

  it('draws colour 7 and "by block" outside of blocks with the foreground colour', () => {
    const entities = [line([62, 7]), line([62, 0])];
    expect(parseDxf(dxf({ entities })).shapes.map((shape) => shape.color)).toEqual([[0, 0, 0], [0, 0, 0]]);
    const onDark = parseDxf(dxf({ entities }), { foregroundColor: [255, 255, 255] });
    expect(onDark.shapes.map((shape) => shape.color)).toEqual([[255, 255, 255], [255, 255, 255]]);
  });
});

describe('line types and line weights', () => {
  const lineTypes = [lineType('CONTINUOUS', []), lineType('DASHED', [3, -1]), lineType('DOTTED', [0, -2])];
  const layers = [layer('PIPES', [62, 5], [6, 'DASHED'], [370, 50]), layer('PLAIN', [62, 7])];

  it('takes the line type of the layer by default', () => {
    const drawing = parseDxf(dxf({ lineTypes, layers, entities: [line([8, 'PIPES']), line([8, 'PLAIN'])] }));
    expect(drawing.shapes[0].lineDash).toEqual([3, 1]);
    expect(drawing.shapes[1].lineDash).toBeUndefined();
  });

  it('prefers the line type of the entity', () => {
    const drawing = parseDxf(
      dxf({ lineTypes, layers, entities: [line([8, 'PIPES'], [6, 'Dotted']), line([8, 'PIPES'], [6, 'CONTINUOUS']), line([8, 'PIPES'], [6, 'UNKNOWN'])] }),
    );
    expect(drawing.shapes.map((shape) => shape.lineDash)).toEqual([[0, 2], undefined, undefined]);
  });

  it('scales dashes with the scale of the entity and of the drawing', () => {
    const header: Group[] = [[9, '$ACADVER'], [1, 'AC1018'], [9, '$LTSCALE'], [40, 2]];
    const drawing = parseDxf(dxf({ header, lineTypes, layers, entities: [line([8, 'PIPES'], [48, 0.5]), line([8, 'PIPES'])] }));
    expect(drawing.shapes.map((shape) => shape.lineDash)).toEqual([[3, 1], [6, 2]]);
  });

  it('converts line weights to millimetres', () => {
    const drawing = parseDxf(
      dxf({ lineTypes, layers, entities: [line([8, 'PIPES']), line([8, 'PIPES'], [370, 18]), line([8, 'PIPES'], [370, -3]), line([8, 'PLAIN'])] }),
    );
    expect(drawing.shapes.map((shape) => shape.lineWeight)).toEqual([0.5, 0.18, undefined, undefined]);
  });
});

describe('hatches', () => {
  const square: Group[] = [[10, 0], [20, 0], [10, 4], [20, 0], [10, 4], [20, 4], [10, 0], [20, 4]];
  const hatch = (name: string, solid: number, paths: Group[][], extra: Group[] = []) =>
    entity('HATCH', [10, 0], [20, 0], [30, 0], [2, name], [70, solid], [71, 0], [91, paths.length], ...paths.flat(), [75, 0], [76, 1], [98, 0], ...extra);
  const polylinePath = (vertices: Group[], count: number, hasBulge = 0): Group[] => [[92, 3], [72, hasBulge], [73, 1], [93, count], ...vertices, [97, 0]];

  it('reads a solid hatch with a polyline boundary', () => {
    const drawing = parseDxf(dxf({ entities: [hatch('SOLID', 1, [polylinePath(square, 4)], [])] }));
    const shape = drawing.shapes[0] as DxfPolygon;
    expect(shape).toMatchObject({ type: 'polygon', fill: 'solid', entity: 'HATCH' });
    expect(shape.pattern).toBeUndefined();
    expect(shape.polygons).toEqual([[[[0, 0], [4, 0], [4, 4], [0, 4], [0, 0]]]]);
    expect(drawing.warnings).toEqual([]);
  });

  it('does not take the elevation point or the seed points for vertices', () => {
    const seeded = hatch('SOLID', 1, [polylinePath(square, 4)]).map((group): Group => (group[0] === 98 ? [98, 1] : group));
    const drawing = parseDxf(dxf({ entities: [[...seeded, [10, 99], [20, 99]]] }));
    expect(drawing.extent).toEqual([0, 0, 4, 4]);
  });

  it('follows bulges of a polyline boundary', () => {
    const circle: Group[] = [[10, -1], [20, 0], [42, 1], [10, 1], [20, 0], [42, 1]];
    const shape = parseDxf(dxf({ entities: [hatch('SOLID', 1, [polylinePath(circle, 2, 1)])] }), { circleSegments: 8 }).shapes[0] as DxfPolygon;
    const ring = shape.polygons[0][0];
    expect(ring).toHaveLength(9);
    for (const [x, y] of ring) expect(Math.hypot(x, y)).toBeCloseTo(1);
    expect(ring[8]).toEqual(ring[0]);
  });

  it('reads edge boundaries made of lines and arcs', () => {
    // a rectangle 4 x 2 with a half-circle cap on the right side
    const edges: Group[] = [
      [92, 1],
      [93, 4],
      [72, 1], [10, 4], [20, 2], [11, 0], [21, 2],
      [72, 1], [10, 0], [20, 2], [11, 0], [21, 0],
      [72, 1], [10, 0], [20, 0], [11, 4], [21, 0],
      [72, 2], [10, 4], [20, 1], [40, 1], [50, 270], [51, 90], [73, 1],
      [97, 0],
    ];
    const shape = parseDxf(dxf({ entities: [hatch('SOLID', 1, [edges])] }), { circleSegments: 8 }).shapes[0] as DxfPolygon;
    expect(rounded(shape.polygons[0][0])).toEqual(
      rounded([[4, 2], [0, 2], [0, 0], [4, 0], [4 + Math.SQRT1_2, 1 - Math.SQRT1_2], [5, 1], [4 + Math.SQRT1_2, 1 + Math.SQRT1_2], [4, 2]]),
    );
  });

  it('reads clockwise arc edges', () => {
    // the same cap drawn from the top to the bottom
    const edges: Group[] = [
      [92, 1],
      [93, 2],
      [72, 2], [10, 4], [20, 1], [40, 1], [50, 270], [51, 90], [73, 0],
      [72, 1], [10, 4], [20, 0], [11, 4], [21, 2],
      [97, 0],
    ];
    const shape = parseDxf(dxf({ entities: [hatch('SOLID', 1, [edges])] }), { circleSegments: 8 }).shapes[0] as DxfPolygon;
    expect(rounded(shape.polygons[0][0])).toEqual(
      rounded([[4, 2], [4 + Math.SQRT1_2, 1 + Math.SQRT1_2], [5, 1], [4 + Math.SQRT1_2, 1 - Math.SQRT1_2], [4, 0], [4, 2]]),
    );
  });

  it('cuts holes and keeps islands', () => {
    const ring = (size: number): Group[] => [[10, -size], [20, -size], [10, size], [20, -size], [10, size], [20, size], [10, -size], [20, size]];
    const paths = [polylinePath(ring(1), 4), polylinePath(ring(3), 4), polylinePath(ring(2), 4)];
    const shape = parseDxf(dxf({ entities: [hatch('SOLID', 1, paths)] })).shapes[0] as DxfPolygon;
    expect(shape.polygons).toHaveLength(2);
    expect(shape.polygons[0].map((r) => r[0])).toEqual([[-3, -3], [-2, -2]]);
    expect(shape.polygons[1].map((r) => r[0])).toEqual([[-1, -1]]);
  });

  it('draws pattern hatches as a lighter fill and says so', () => {
    const drawing = parseDxf(dxf({ entities: [hatch('ANSI31', 0, [polylinePath(square, 4)], [[52, 0], [41, 1], [78, 1], [53, 45], [43, 0], [44, 0], [45, -2], [46, 2], [79, 0]])] }), { locale: 'en' });
    expect(drawing.shapes[0]).toMatchObject({ type: 'polygon', fill: 'pattern', pattern: 'ANSI31' });
    expect(drawing.warnings.map((warning) => warning.message)).toEqual(['Pattern hatches are drawn as a translucent fill (count: 1).']);
  });

  it('skips a hatch without a usable boundary', () => {
    expect(parseDxf(dxf({ entities: [hatch('SOLID', 1, [])] })).shapes).toEqual([]);
    expect(parseDxf(dxf({ entities: [hatch('SOLID', 1, [polylinePath([[10, 0], [20, 0], [10, 1], [20, 1]], 2)])] })).shapes).toEqual([]);
  });
});
