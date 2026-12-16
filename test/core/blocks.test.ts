import { describe, expect, it } from 'vitest';

import { parseDxf } from 'ol-dxf';
import type { DxfPolyline, DxfText } from 'ol-dxf';
import { dxf, entity, layer, lineType, rounded } from '../helpers/dxf.js';

const UNIT_LINE = entity('LINE', [8, '0'], [62, 0], [10, 0], [20, 0], [11, 1], [21, 0]);

describe('block inserts', () => {
  it('places block content at the insertion point with scale and rotation', () => {
    const drawing = parseDxf(
      dxf({
        blocks: { ARROW: [UNIT_LINE] },
        entities: [entity('INSERT', [5, 'AB'], [2, 'ARROW'], [10, 10], [20, 20], [41, 2], [42, 2], [50, 90])],
      }),
    );
    const line = drawing.shapes[0] as DxfPolyline;
    expect(rounded(line.points)).toEqual([[10, 20], [10, 22]]);
    expect(line).toMatchObject({ entity: 'LINE', block: 'ARROW', handle: 'AB' });
  });

  it('finds blocks whatever the case of the name', () => {
    const drawing = parseDxf(dxf({ blocks: { Arrow: [UNIT_LINE] }, entities: [entity('INSERT', [2, 'ARROW'], [10, 0], [20, 0])] }));
    expect(drawing.shapes).toHaveLength(1);
  });

  it('subtracts the base point of the block', () => {
    const text = dxf({ blocks: { B: [UNIT_LINE] }, entities: [entity('INSERT', [2, 'B'], [10, 10], [20, 10])] }).replace(
      / 10\n0\n 20\n0\n( {2}0\nLINE)/,
      ' 10\n5\n 20\n5\n$1',
    );
    expect((parseDxf(text).shapes[0] as DxfPolyline).points).toEqual([[5, 5], [6, 5]]);
  });

  it('gives "by block" content the look of the insert and layer-0 content its layer', () => {
    const drawing = parseDxf(
      dxf({
        lineTypes: [lineType('DASHED', [2, -1])],
        layers: [layer('SYMBOLS', [62, 3]), layer('FIXED', [62, 5])],
        blocks: {
          MIXED: [
            entity('LINE', [8, '0'], [62, 0], [6, 'BYBLOCK'], [370, -2], [10, 0], [20, 0], [11, 1], [21, 0]),
            entity('LINE', [8, '0'], [10, 0], [20, 0], [11, 1], [21, 0]),
            entity('LINE', [8, 'FIXED'], [10, 0], [20, 0], [11, 1], [21, 0]),
          ],
        },
        entities: [entity('INSERT', [8, 'SYMBOLS'], [2, 'MIXED'], [62, 1], [6, 'DASHED'], [370, 50], [10, 0], [20, 0])],
      }),
    );
    const [byBlock, byLayer, fixed] = drawing.shapes;
    expect(byBlock).toMatchObject({ layer: 'SYMBOLS', color: [255, 0, 0], lineDash: [2, 1], lineWeight: 0.5 });
    // "by layer" on layer 0 means the layer of the insert
    expect(byLayer).toMatchObject({ layer: 'SYMBOLS', color: [0, 255, 0] });
    expect(byLayer.lineDash).toBeUndefined();
    expect(fixed).toMatchObject({ layer: 'FIXED', color: [0, 0, 255] });
  });

  it('expands nested blocks', () => {
    const drawing = parseDxf(
      dxf({
        blocks: {
          INNER: [UNIT_LINE],
          OUTER: [entity('INSERT', [8, '0'], [62, 0], [2, 'INNER'], [10, 5], [20, 0], [41, 2], [42, 2])],
        },
        entities: [entity('INSERT', [8, 'A'], [62, 2], [2, 'OUTER'], [10, 100], [20, 0], [50, 180])],
      }),
    );
    const line = drawing.shapes[0] as DxfPolyline;
    expect(rounded(line.points)).toEqual([[95, 0], [93, 0]]);
    expect(line).toMatchObject({ layer: 'A', color: [255, 255, 0], block: 'OUTER' });
  });

  it('stops at blocks that contain themselves', () => {
    const drawing = parseDxf(
      dxf({
        blocks: { LOOP: [UNIT_LINE, entity('INSERT', [2, 'LOOP'], [10, 1], [20, 0])] },
        entities: [entity('INSERT', [2, 'LOOP'], [10, 0], [20, 0])],
      }),
    );
    expect(drawing.shapes.length).toBeGreaterThan(1);
    expect(drawing.shapes.length).toBeLessThan(100);
    expect(drawing.warnings.map((warning) => warning.key)).toContain('warning.blockNestingTooDeep');
  });

  it('repeats an insert in rows and columns', () => {
    const drawing = parseDxf(
      dxf({
        blocks: { B: [entity('POINT', [10, 0], [20, 0])] },
        entities: [entity('INSERT', [2, 'B'], [10, 0], [20, 0], [70, 3], [71, 2], [44, 10], [45, 5])],
      }),
    );
    const positions = drawing.shapes.map((shape) => (shape.type === 'point' ? shape.position : []));
    expect(positions).toEqual([[0, 0], [0, 5], [10, 0], [10, 5], [20, 0], [20, 5]]);
  });

  it('scales widths, dashes and texts with the insert', () => {
    const drawing = parseDxf(
      dxf({
        lineTypes: [lineType('DASHED', [2, -1])],
        blocks: {
          B: [
            entity('LWPOLYLINE', [6, 'DASHED'], [43, 0.5], [10, 0], [20, 0], [10, 1], [20, 0]),
            entity('TEXT', [10, 1], [20, 1], [40, 2], [1, 'x'], [50, 10]),
          ],
        },
        entities: [entity('INSERT', [2, 'B'], [10, 0], [20, 0], [41, 3], [42, 3], [50, 20])],
      }),
    );
    const [line, text] = drawing.shapes as [DxfPolyline, DxfText];
    expect(line.width).toBeCloseTo(1.5);
    expect(rounded([line.lineDash!])).toEqual([[6, 3]]);
    expect(text.height).toBeCloseTo(6);
    expect(text.rotation).toBeCloseTo(30);
  });

  it('keeps texts of mirrored inserts readable', () => {
    const drawing = parseDxf(
      dxf({
        blocks: { B: [entity('TEXT', [10, 1], [20, 0], [40, 1], [1, 'x'])] },
        entities: [entity('INSERT', [2, 'B'], [10, 0], [20, 0], [41, -1])],
      }),
    );
    const text = drawing.shapes[0] as DxfText;
    expect(rounded([text.position])).toEqual([[-1, 0]]);
    expect(text.rotation).toBeCloseTo(0);
    expect(text.align).toBe('right');
  });

  it('draws visible attributes of an insert', () => {
    const drawing = parseDxf(
      dxf({
        blocks: { TAGGED: [UNIT_LINE, entity('ATTDEF', [10, 0], [20, 1], [40, 1], [1, 'default'], [2, 'NUMBER'])] },
        entities: [
          entity('INSERT', [5, '1F'], [8, 'A'], [2, 'TAGGED'], [66, 1], [10, 0], [20, 0]),
          entity('ATTRIB', [8, 'A'], [10, 0], [20, 1], [40, 1], [1, '17'], [2, 'NUMBER'], [70, 0], [72, 1], [11, 0.5], [21, 1], [74, 2]),
          entity('ATTRIB', [8, 'A'], [10, 0], [20, 2], [40, 1], [1, 'secret'], [2, 'HIDDEN'], [70, 1]),
          entity('SEQEND'),
          entity('POINT', [10, 5], [20, 5]),
        ],
      }),
    );
    expect(drawing.shapes.map((shape) => shape.entity)).toEqual(['LINE', 'ATTRIB', 'POINT']);
    expect(drawing.shapes[1]).toMatchObject({ text: '17', position: [0.5, 1], align: 'center', baseline: 'middle', block: 'TAGGED', handle: '1F' });
    expect(drawing.warnings).toEqual([]);
  });

  it('warns about inserts of blocks that are not defined', () => {
    const drawing = parseDxf(
      dxf({ entities: [entity('INSERT', [2, 'GHOST'], [10, 0], [20, 0]), entity('INSERT', [2, 'GHOST'], [10, 1], [20, 1])] }),
      { locale: 'en' },
    );
    expect(drawing.warnings[0]).toMatchObject({ key: 'warning.blockNotFound', params: { name: 'GHOST', count: 2 } });
    expect(drawing.warnings[0].message).toBe('Block "GHOST" is not defined in the file (skipped inserts: 2).');
  });

  it('does not draw block definitions that are never inserted', () => {
    const drawing = parseDxf(dxf({ blocks: { UNUSED: [UNIT_LINE, entity('SPLINE')] }, entities: [entity('POINT', [10, 0], [20, 0])] }));
    expect(drawing.shapes).toHaveLength(1);
    expect(drawing.warnings).toEqual([]);
  });
});
