import { describe, expect, it } from 'vitest';

import { aciColor, trueColor } from 'ol-dxf';
import { arcPoints, bulgedPolyline, ocsTransform, ringsToPolygons, sweepBetween } from '../../src/core/geometry.js';
import { dashPattern } from '../../src/core/parse.js';
import { decodeSpecialCharacters, plainMText } from '../../src/core/text.js';
import { rounded } from '../helpers/dxf.js';

describe('colours', () => {
  it('knows the basic colours', () => {
    expect(aciColor(1)).toEqual([255, 0, 0]);
    expect(aciColor(2)).toEqual([255, 255, 0]);
    expect(aciColor(3)).toEqual([0, 255, 0]);
    expect(aciColor(4)).toEqual([0, 255, 255]);
    expect(aciColor(5)).toEqual([0, 0, 255]);
    expect(aciColor(6)).toEqual([255, 0, 255]);
    expect(aciColor(8)).toEqual([65, 65, 65]);
    expect(aciColor(9)).toEqual([128, 128, 128]);
  });

  it('computes the rest of the AutoCAD palette', () => {
    // reference values from the AutoCAD Color Index table
    expect(aciColor(10)).toEqual([255, 0, 0]);
    expect(aciColor(11)).toEqual([255, 127, 127]);
    expect(aciColor(21)).toEqual([255, 159, 127]);
    expect(aciColor(30)).toEqual([255, 127, 0]);
    expect(aciColor(34)).toEqual([153, 76, 0]);
    expect(aciColor(52)).toEqual([204, 204, 0]);
    expect(aciColor(94)).toEqual([0, 153, 0]);
    expect(aciColor(141)).toEqual([127, 223, 255]);
    expect(aciColor(170)).toEqual([0, 0, 255]);
    expect(aciColor(240)).toEqual([255, 0, 63]);
    expect(aciColor(249)).toEqual([76, 38, 47]);
    expect(aciColor(250)).toEqual([51, 51, 51]);
    expect(aciColor(255)).toEqual([255, 255, 255]);
  });

  it('draws colour 7 with the foreground colour', () => {
    expect(aciColor(7)).toEqual([0, 0, 0]);
    expect(aciColor(7, [255, 255, 255])).toEqual([255, 255, 255]);
    expect(aciColor(999)).toEqual([0, 0, 0]);
  });

  it('returns a fresh array every time', () => {
    aciColor(1)[0] = 0;
    expect(aciColor(1)).toEqual([255, 0, 0]);
  });

  it('unpacks true colours', () => {
    expect(trueColor(0xff8000)).toEqual([255, 128, 0]);
    expect(trueColor(16711680)).toEqual([255, 0, 0]);
  });
});

describe('geometry', () => {
  it('measures sweeps counter-clockwise', () => {
    expect(sweepBetween(0, 90)).toBeCloseTo(Math.PI / 2);
    expect(sweepBetween(270, 90)).toBeCloseTo(Math.PI);
    expect(sweepBetween(0, 360)).toBeCloseTo(2 * Math.PI);
    expect(sweepBetween(45, 45)).toBeCloseTo(2 * Math.PI);
  });

  it('approximates arcs with segments, both ends included', () => {
    const points = arcPoints([10, 10], 2, 0, Math.PI, 8);
    expect(points).toHaveLength(5);
    expect(rounded(points)).toEqual(rounded([[12, 10], [10 + Math.SQRT2, 10 + Math.SQRT2], [10, 12], [10 - Math.SQRT2, 10 + Math.SQRT2], [8, 10]]));
  });

  it('turns a bulge of 1 into a half circle on the right of the direction of travel', () => {
    const points = bulgedPolyline([{ point: [0, 0], bulge: 1 }, { point: [2, 0], bulge: 0 }], false, 8);
    expect(rounded(points)).toEqual(rounded([[0, 0], [1 - Math.SQRT1_2, -Math.SQRT1_2], [1, -1], [1 + Math.SQRT1_2, -Math.SQRT1_2], [2, 0]]));
  });

  it('bends the other way for a negative bulge', () => {
    const points = bulgedPolyline([{ point: [0, 0], bulge: -1 }, { point: [2, 0], bulge: 0 }], false, 8);
    expect(rounded(points)[2]).toEqual([1, 1]);
  });

  it('closes a polyline with the bulge of its last vertex', () => {
    const circle = bulgedPolyline([{ point: [-1, 0], bulge: 1 }, { point: [1, 0], bulge: 1 }], true, 8);
    expect(circle).toHaveLength(8);
    for (const [x, y] of circle) expect(Math.hypot(x, y)).toBeCloseTo(1);
    // an open polyline ignores it
    expect(bulgedPolyline([{ point: [-1, 0], bulge: 0 }, { point: [1, 0], bulge: 1 }], false, 8)).toHaveLength(2);
  });

  it('survives vertices at the same place', () => {
    expect(bulgedPolyline([{ point: [1, 1], bulge: 0.5 }, { point: [1, 1], bulge: 0 }], false, 8)).toEqual([[1, 1], [1, 1]]);
  });

  it('mirrors objects extruded downwards', () => {
    expect(ocsTransform([0, 0, 1], 0)).toEqual([1, 0, 0, 1, 0, 0]);
    expect(rounded([ocsTransform([0, 0, -1], 5)])).toEqual([[-1, 0, 0, 1, 0, 0]]);
  });

  it('builds polygons with holes and islands from nested rings', () => {
    const square = (size: number) => [[-size, -size], [size, -size], [size, size], [-size, size], [-size, -size]];
    const far = square(1).map(([x, y]) => [x + 100, y]);
    const polygons = ringsToPolygons([square(1), far, square(3), square(2)]);
    // the outer ring with its hole, the island inside the hole, and the separate ring
    expect(polygons).toHaveLength(3);
    expect(polygons[0]).toEqual([square(3), square(2)]);
    expect(polygons).toContainEqual([square(1)]);
    expect(polygons).toContainEqual([far]);
  });
});

describe('line types', () => {
  it('converts dashes and gaps', () => {
    expect(dashPattern([3, -1])).toEqual([3, 1]);
    expect(dashPattern([3, -1, 0, -1])).toEqual([3, 1, 0, 1]);
  });

  it('keeps dots as dashes of zero length', () => {
    expect(dashPattern([0, -2])).toEqual([0, 2]);
  });

  it('treats a pattern without gaps as a continuous line', () => {
    expect(dashPattern([])).toBeUndefined();
    expect(dashPattern([5])).toBeUndefined();
  });

  it('normalises patterns that start with a gap or end with a dash', () => {
    expect(dashPattern([-1, 3])).toEqual([3, 1]);
    expect(dashPattern([2, -1, 2])).toEqual([4, 1]);
  });
});

describe('text codes', () => {
  it('decodes special characters', () => {
    expect(decodeSpecialCharacters('%%c100')).toBe('Ø100');
    expect(decodeSpecialCharacters('45%%d %%p0.5')).toBe('45° ±0.5');
    expect(decodeSpecialCharacters('%%uunderlined%%u 100%%%')).toBe('underlined 100%');
    expect(decodeSpecialCharacters('%%065BC')).toBe('ABC');
    expect(decodeSpecialCharacters('\\U+0141\\U+00f3d\\U+017A')).toBe('Łódź');
  });

  it('strips MTEXT formatting', () => {
    expect(plainMText('{\\fArial|b1|i0|c238;Title}\\Psecond line')).toBe('Title\nsecond line');
    expect(plainMText('\\A1;\\H2.5x;\\C1;red \\Lunderlined\\l')).toBe('red underlined');
    expect(plainMText('1\\~000 m\\S2^;')).toBe('1 000 m2');
    expect(plainMText('\\S1/2; and \\S3#4;')).toBe('1/2 and 3/4');
    expect(plainMText('a^Jb^Ic')).toBe('a\nb c');
  });

  it('keeps escaped characters', () => {
    expect(plainMText('C:\\\\dir \\{not a group\\}')).toBe('C:\\dir {not a group}');
  });
});
