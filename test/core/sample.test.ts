import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { parseDxf } from 'ol-dxf';
import type { DxfLines, DxfPoint, DxfShape, DxfText } from 'ol-dxf';
import { fixture } from '../helpers/dxf.js';

describe('sample drawing', () => {
  const drawing = parseDxf(fixture('sample.dxf'), { locale: 'en' });
  const count = (predicate: (shape: DxfShape) => boolean) => drawing.shapes.filter(predicate).length;

  it('reads the header', () => {
    expect(drawing.version).toBe('AC1018');
    expect(drawing.codePage).toBe('ANSI_1250');
  });

  it('converts every supported entity', () => {
    const byEntity: Record<string, number> = {};
    for (const shape of drawing.shapes) byEntity[shape.entity] = (byEntity[shape.entity] ?? 0) + 1;
    expect(byEntity).toEqual({
      LWPOLYLINE: 14,
      POLYLINE: 1,
      HATCH: 4,
      LINE: 8,
      CIRCLE: 1,
      ARC: 1,
      ELLIPSE: 1,
      SPLINE: 1,
      POINT: 8,
      SOLID: 1,
      TEXT: 7,
      MTEXT: 1,
      // the line of the leader and its arrowhead
      LEADER: 2,
      DIMENSION: 1,
    });
    expect(count((shape) => shape.type === 'polyline')).toBe(26);
    // the lines of the pattern hatch and the line of the leader
    expect(count((shape) => shape.type === 'lines')).toBe(2);
    expect(count((shape) => shape.type === 'polygon')).toBe(6);
    expect(count((shape) => shape.type === 'point')).toBe(8);
    expect(count((shape) => shape.type === 'text')).toBe(9);
  });

  it('draws the pattern hatch line by line', () => {
    const lawn = drawing.shapes.find((shape): shape is DxfLines => shape.type === 'lines' && shape.hatch === true)!;
    expect(lawn.pattern).toBe('ANSI31');
    expect(lawn.lines.length).toBeGreaterThan(10);
  });

  it('labels survey points with their numbers', () => {
    const labels = drawing.shapes.filter((shape): shape is DxfPoint => shape.type === 'point').map((shape) => shape.label);
    expect(labels.filter(Boolean)).toEqual(['101', '102']);
  });

  it('writes the text of a dimension that has no block', () => {
    expect(drawing.shapes.find((shape) => shape.entity === 'DIMENSION')).toMatchObject({ type: 'text', text: '40.00', align: 'center' });
  });

  it('decodes Polish letters from the code page of the drawing', () => {
    const texts = drawing.shapes.filter((shape): shape is DxfText => shape.type === 'text').map((shape) => shape.text);
    expect(texts).toContain('ul. Żółwia');
    expect(texts).toContain('wØ100');
    expect(texts).toContain('Mapa przykładowa\nObręb: Zażółć Gęślą\nskala 1:500');
  });

  it('expands block inserts, also nested ones', () => {
    expect(count((shape) => shape.block === 'DRZEWO')).toBe(9);
    // two manholes: a square and the dot of the nested block each
    expect(drawing.shapes.filter((shape) => shape.block === 'STUDZIENKA').map((shape) => shape.entity)).toEqual(['LWPOLYLINE', 'HATCH', 'LWPOLYLINE', 'HATCH']);
    // the green tree overrides the colour of its layer
    expect(count((shape) => shape.block === 'DRZEWO' && shape.color.join() === '0,255,0')).toBe(3);
  });

  it('lists the layers', () => {
    expect(drawing.layers.map((layer) => layer.name)).toEqual(['0', 'DZIALKI', 'BUDYNKI', 'UZBROJENIE', 'OGRODZENIA', 'OPISY', 'SYMBOLE', 'ROBOCZA']);
    expect(drawing.layers.filter((layer) => !layer.visible).map((layer) => layer.name)).toEqual(['ROBOCZA']);
    expect(drawing.layers.reduce((sum, layer) => sum + layer.shapeCount, 0)).toBe(drawing.shapes.length);
  });

  it('reports what it could not draw exactly', () => {
    expect(drawing.warnings.map((warning) => warning.message)).toEqual([
      'Block "BRAK_BLOKU" is not defined in the file (skipped inserts: 1).',
      'Skipped unsupported objects of type IMAGE (count: 1).',
    ]);
  });

  it('computes the extent', () => {
    expect(drawing.extent).toEqual([6499990, 5799994, 6500090, 5800072]);
  });
});

/**
 * Real drawings cannot be published with the library, so they are checked only on a machine that has them:
 * set OL_DXF_SAMPLES to a directory with DXF files.
 */
const samples = process.env.OL_DXF_SAMPLES;

describe.skipIf(!samples)('local real-world drawings', () => {
  const files = samples ? readdirSync(samples).filter((name) => /\.dxf$/i.test(name)) : [];

  it.each(files)('%s', (name) => {
    const bytes = readFileSync(join(samples!, name));
    const started = performance.now();
    const drawing = parseDxf(bytes, { locale: 'en' });
    const elapsed = performance.now() - started;
    console.log(`${name}: ${(bytes.length / 1e6).toFixed(1)} MB, ${drawing.shapes.length} shapes, ${elapsed.toFixed(0)} ms`, drawing.warnings.map((warning) => warning.message));
    expect(drawing.shapes.length).toBeGreaterThan(0);
    expect(drawing.extent).not.toBeNull();
    // counted, not asserted one by one: a large drawing has millions of coordinates
    let invalid = 0;
    for (const shape of drawing.shapes) {
      const positions =
        shape.type === 'polyline'
          ? shape.points
          : shape.type === 'lines'
            ? shape.lines.flat()
            : shape.type === 'polygon'
              ? shape.polygons.flat(2)
              : [shape.position];
      for (const position of positions) if (!Number.isFinite(position[0]) || !Number.isFinite(position[1])) invalid++;
    }
    expect(invalid).toBe(0);
  }, 60000);
});
