import { describe, expect, it } from 'vitest';

import { parseDxf } from 'ol-dxf';
import type { DxfLines, DxfPolygon, DxfPolyline, DxfShape, DxfText } from 'ol-dxf';
import { dxf, entity, layer, rounded } from '../helpers/dxf.js';
import type { DxfParts, Group } from '../helpers/dxf.js';

function shapesOf(parts: DxfParts): DxfShape[] {
  return parseDxf(dxf(parts)).shapes;
}

describe('dimensions', () => {
  const header: Group[] = [[9, '$ACADVER'], [1, 'AC1018'], [9, '$DIMSCALE'], [40, 2], [9, '$DIMDEC'], [70, 1], [9, '$DIMDSEP'], [70, 44]];
  const dimension = (...groups: Group[]) =>
    entity('DIMENSION', [5, 'D1'], [8, 'Wymiary'], [62, 3], ...groups, [10, 0], [20, 0], [11, 5], [21, 5], [70, 0], [42, 12.345], [50, 90]);

  it('draws a dimension from its block, with the look of the dimension', () => {
    const drawing = parseDxf(
      dxf({
        layers: [layer('Wymiary', [62, 1]), layer('Defpoints', [62, 7])],
        blocks: {
          '*D1': [
            entity('LINE', [8, '0'], [62, 0], [10, 0], [20, 0], [11, 0], [21, 10]),
            entity('MTEXT', [8, '0'], [10, 1], [20, 5], [40, 1], [1, '10.00']),
            entity('POINT', [8, 'Defpoints'], [10, 0], [20, 0]),
          ],
        },
        entities: [dimension([2, '*D1'])],
      }),
    );
    const [line, text, definitionPoint] = drawing.shapes;
    // "by block" takes the colour of the dimension, layer 0 takes its layer
    expect(line).toMatchObject({ type: 'polyline', layer: 'Wymiary', color: [0, 255, 0], entity: 'LINE', block: '*D1', handle: 'D1' });
    expect(text).toMatchObject({ type: 'text', text: '10.00', layer: 'Wymiary', color: [255, 0, 0], handle: 'D1' });
    // definition points stay on their non-plotting layer, which is not visible
    expect(definitionPoint).toMatchObject({ type: 'point', layer: 'Defpoints' });
    expect(drawing.layers.find((drawingLayer) => drawingLayer.name === 'Defpoints')!.visible).toBe(false);
    expect(drawing.warnings).toEqual([]);
  });

  it('moves the block by the insertion point of the dimension', () => {
    const shapes = shapesOf({
      blocks: { '*D2': [entity('LINE', [10, 0], [20, 0], [11, 1], [21, 0])] },
      entities: [dimension([2, '*D2'], [12, 100], [22, 50])],
    });
    expect((shapes[0] as DxfPolyline).points).toEqual([[100, 50], [101, 50]]);
  });

  it('writes the measurement as the header says when the block is missing', () => {
    const [shape] = shapesOf({ header, entities: [dimension([2, '*D9'])] }) as DxfText[];
    expect(shape).toMatchObject({
      type: 'text',
      entity: 'DIMENSION',
      position: [5, 5],
      text: '12,3',
      // $DIMTXT (2.5 by default) times $DIMSCALE
      height: 5,
      rotation: 90,
      align: 'center',
      baseline: 'middle',
    });
  });

  it('uses the defaults of CAD programs without header variables', () => {
    const [shape] = shapesOf({ entities: [dimension()] }) as DxfText[];
    expect(shape).toMatchObject({ text: '12.35', height: 2.5 });
  });

  it('puts the measurement into the override text and hides a suppressed text', () => {
    const [overridden] = shapesOf({ header, entities: [dimension([1, '<> m'])] }) as DxfText[];
    expect(overridden.text).toBe('12,3 m');
    expect(shapesOf({ header, entities: [dimension([1, ' '])] })).toEqual([]);
  });

  it('prefers the rotation of the text to the angle of the dimension line', () => {
    const [shape] = shapesOf({ entities: [dimension([53, 30])] }) as DxfText[];
    expect(shape.rotation).toBe(30);
  });
});

describe('leaders', () => {
  it('draws a leader as a line with a filled arrowhead', () => {
    const [line, arrow] = shapesOf({ entities: [entity('LEADER', [5, 'L1'], [8, 'Opisy'], [71, 1], [10, 0], [20, 0], [10, 5], [20, 0], [10, 8], [20, 3])] });
    expect(line).toMatchObject({ type: 'lines', layer: 'Opisy', entity: 'LEADER', handle: 'L1', lines: [[[0, 0], [5, 0], [8, 3]]] });
    expect(arrow).toMatchObject({ type: 'polygon', fill: 'solid', layer: 'Opisy', entity: 'LEADER', handle: 'L1' });
    // the default arrowhead: 2.5 long ($DIMASZ) and a third of that wide, with the tip at the first vertex
    expect(rounded((arrow as DxfPolygon).polygons[0][0], 4)).toEqual(rounded([[0, 0], [2.5, 2.5 / 6], [2.5, -2.5 / 6], [0, 0]], 4));
  });

  it('draws no arrowhead when the leader has none', () => {
    const shapes = shapesOf({ entities: [entity('LEADER', [71, 0], [10, 0], [20, 0], [10, 5], [20, 5])] });
    expect(shapes.map((shape) => shape.type)).toEqual(['lines']);
  });

  it('skips a leader without a line', () => {
    expect(shapesOf({ entities: [entity('LEADER', [71, 1], [10, 0], [20, 0])] })).toEqual([]);
  });

  it('draws a multileader with its landing, arrowhead and text', () => {
    const [lines, arrow, text] = shapesOf({
      entities: [
        entity(
          'MULTILEADER',
          [8, 'Opisy'],
          [300, 'CONTEXT_DATA{'],
          [41, 2],
          [140, 1],
          [304, '{\\fArial|b0;Dz. 12}'],
          [12, 6],
          [22, 5],
          [13, 1],
          [23, 0],
          [171, 1],
          [302, 'LEADER{'],
          [10, 5],
          [20, 5],
          [11, 1],
          [21, 0],
          [40, 1],
          [304, 'LEADER_LINE{'],
          [10, 0],
          [20, 0],
          [305, '}'],
          [303, '}'],
          [301, '}'],
        ),
      ],
    });
    // the line from the arrowhead to the connection point, then the landing along the dogleg vector
    expect((lines as DxfLines).lines).toEqual([[[0, 0], [5, 5]], [[5, 5], [6, 5]]]);
    expect(arrow).toMatchObject({ type: 'polygon', fill: 'solid' });
    expect(text).toMatchObject({ type: 'text', text: 'Dz. 12', position: [6, 5], height: 2, rotation: 0, align: 'left', baseline: 'top' });
  });

  it('reads MLEADER, the other name of the entity', () => {
    const shapes = shapesOf({
      entities: [entity('MLEADER', [300, 'CONTEXT_DATA{'], [140, 1], [302, 'LEADER{'], [10, 5], [20, 0], [304, 'LEADER_LINE{'], [10, 0], [20, 0], [305, '}'], [303, '}'], [301, '}'])],
    });
    expect(shapes.map((shape) => shape.type)).toEqual(['lines', 'polygon']);
  });
});

describe('arrowheads', () => {
  const blockRecords = [entity('BLOCK_RECORD', [5, '1F'], [2, '_Oblique']), entity('BLOCK_RECORD', [5, '2A'], [2, '_Dot']), entity('BLOCK_RECORD', [5, '3B'], [2, 'MyArrow']), entity('BLOCK_RECORD', [5, '4C'], [2, '_ArchTick'])];
  const dimStyles = [entity('DIMSTYLE', [105, '27'], [2, 'Opisy'], [40, 1], [41, 2], [341, '1F'])];
  const leader = (...extra: Group[]) => entity('LEADER', [3, 'Opisy'], [71, 1], [10, 0], [20, 0], [10, 5], [20, 0], ...extra);
  const override = (handle: string): Group[] => [[1001, 'ACAD'], [1000, 'DSTYLE'], [1002, '{'], [1070, 341], [1005, handle], [1002, '}']];

  it('draws the arrowhead of the dimension style as a built-in shape', () => {
    const shapes = shapesOf({ blockRecords, dimStyles, entities: [leader()] });
    expect(shapes).toHaveLength(2);
    // an oblique stroke of size 2, turned with the leader
    expect(shapes[1]).toMatchObject({ type: 'lines' });
    expect(rounded((shapes[1] as DxfLines).lines[0])).toEqual([[1, 1], [-1, -1]]);
    expect((shapes[1] as DxfLines).width).toBeUndefined();
  });

  it('takes the arrowhead overridden in the extended data', () => {
    const shapes = shapesOf({ blockRecords, dimStyles, entities: [leader(...override('2A'))] });
    expect(shapes[1]).toMatchObject({ type: 'polygon', fill: 'solid' });
    // a dot: a circle of diameter half the arrow size
    for (const [x, y] of (shapes[1] as DxfPolygon).polygons[0][0]) expect(Math.hypot(x, y)).toBeCloseTo(0.5);
  });

  it('takes the size and the scale overridden in the extended data', () => {
    const sized: Group[] = [[1001, 'ACAD'], [1000, 'DSTYLE'], [1002, '{'], [1070, 41], [1040, 3], [1070, 40], [1040, 2], [1002, '}']];
    const shapes = shapesOf({ blockRecords, dimStyles, entities: [leader(...sized)] });
    expect(rounded((shapes[1] as DxfLines).lines[0])).toEqual([[3, 3], [-3, -3]]);
  });

  it('gives the architectural tick a width that grows with the arrow size', () => {
    const shapes = shapesOf({ blockRecords, dimStyles, entities: [leader(...override('4C'))] });
    expect((shapes[1] as DxfLines).width).toBeCloseTo(0.3);
  });

  it('draws an arrowhead from its block when the file has it', () => {
    const shapes = shapesOf({
      blockRecords,
      dimStyles,
      blocks: { _Oblique: [entity('LINE', [8, '0'], [62, 0], [10, 0], [20, 0], [11, -1], [21, 0])] },
      entities: [[...leader(), [8, 'Opisy'], [62, 1], [5, 'L7']]],
    });
    // the block is of unit size, with the tip at its base point and the shaft along -X
    expect(shapes[1]).toMatchObject({ type: 'polyline', entity: 'LINE', layer: 'Opisy', color: [255, 0, 0], block: '_Oblique', handle: 'L7' });
    expect(rounded((shapes[1] as DxfPolyline).points)).toEqual([[0, 0], [2, 0]]);
  });

  it('takes the arrowhead of the header when the file has no dimension style', () => {
    const header: Group[] = [[9, '$DIMASZ'], [40, 4], [9, '$DIMLDRBLK'], [1, '_Open90']];
    const shapes = shapesOf({ header, entities: [entity('LEADER', [71, 1], [10, 0], [20, 0], [10, 5], [20, 0])] });
    expect(rounded((shapes[1] as DxfLines).lines[0])).toEqual([[2, -2], [0, 0], [2, 2]]);
  });

  const objects = [entity('MLEADERSTYLE', [5, 'AA'], [341, '1F'], [44, 1], [142, 2])];
  const styledMultiLeader = (...extra: Group[]) =>
    entity('MULTILEADER', [300, 'CONTEXT_DATA{'], [302, 'LEADER{'], [10, 5], [20, 0], [304, 'LEADER_LINE{'], [10, 0], [20, 0], [305, '}'], [303, '}'], [301, '}'], [340, 'AA'], ...extra);

  it('takes the arrowhead of a multileader and its size from the multileader style', () => {
    const shapes = shapesOf({ blockRecords, objects, entities: [styledMultiLeader()] });
    expect(shapes).toHaveLength(2);
    expect(rounded((shapes[1] as DxfLines).lines[0])).toEqual([[1, 1], [-1, -1]]);
  });

  it('draws the default arrow when the multileader overrides the arrowhead of the style with none', () => {
    const shapes = shapesOf({ blockRecords, objects, entities: [styledMultiLeader([90, 256], [42, 2], [342, '0'])] });
    expect(shapes[1]).toMatchObject({ type: 'polygon', fill: 'solid' });
    expect(rounded((shapes[1] as DxfPolygon).polygons[0][0], 4)).toEqual(rounded([[0, 0], [2, 2 / 6], [2, -2 / 6], [0, 0]], 4));
  });

  it('draws a multileader arrowhead from its block in the file', () => {
    const shapes = shapesOf({
      blockRecords,
      blocks: { MyArrow: [entity('LINE', [10, 0], [20, 0], [11, -1], [21, 0])] },
      entities: [entity('MULTILEADER', [300, 'CONTEXT_DATA{'], [140, 1], [302, 'LEADER{'], [10, 5], [20, 0], [304, 'LEADER_LINE{'], [10, 0], [20, 0], [305, '}'], [303, '}'], [301, '}'], [342, '3B'])],
    });
    expect(shapes).toHaveLength(2);
    expect(rounded((shapes[1] as DxfPolyline).points)).toEqual([[0, 0], [1, 0]]);
  });

  it('draws no arrowhead of size zero', () => {
    const shapes = shapesOf({ entities: [entity('MULTILEADER', [300, 'CONTEXT_DATA{'], [302, 'LEADER{'], [10, 5], [20, 0], [304, 'LEADER_LINE{'], [10, 0], [20, 0], [305, '}'], [303, '}'], [301, '}'])] });
    expect(shapes.map((shape) => shape.type)).toEqual(['lines']);
  });
});
