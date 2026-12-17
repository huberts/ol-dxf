import { toRadians } from './geometry.js';
import type { DxfRecord } from './groups.js';
import type { Position } from './types.js';

/**
 * A family of parallel lines of a hatch pattern: direction (code 53, degrees), base point (43/44), offset of
 * the next line (45/46, across and along the line) and dashes (49: positive is a dash, negative a gap, zero
 * a dot). In a HATCH entity the values are already scaled and rotated by the scale and angle of the pattern.
 */
export interface HatchPatternLine {
  angle: number;
  base: Position;
  offset: Position;
  dashes: number[];
}

/** More segments than this would take too long to draw, and at that density they blur into a stain anyway. */
const MAX_HATCH_SEGMENTS = 20000;

/** A dot is drawn as a dash of this part of the pattern length, so that it is visible. */
const DOT_LENGTH_PER_PATTERN = 0.02;

const MINIMUM_LENGTH = 1e-9;

/** Pattern definition of a HATCH: the number of lines (code 78) followed by the lines, in a fixed order of codes. */
export function readHatchPattern(record: DxfRecord): HatchPatternLine[] {
  const countIndex = record.indexOf(78);
  if (countIndex < 0) return [];
  const lineCount = Number.parseInt(record.valueAt(countIndex), 10) || 0;
  let cursor = countIndex + 1;
  const read = (code: number): number => {
    if (record.codeAt(cursor) !== code) return 0;
    const value = Number.parseFloat(record.valueAt(cursor++));
    return Number.isFinite(value) ? value : 0;
  };
  const pattern: HatchPatternLine[] = [];
  for (let k = 0; k < lineCount; k++) {
    const angle = read(53);
    const base = [read(43), read(44)];
    const offset = [read(45), read(46)];
    const dashCount = read(79);
    const dashes: number[] = [];
    for (let d = 0; d < dashCount; d++) dashes.push(read(49));
    pattern.push({ angle, base, offset, dashes });
  }
  return pattern;
}

/**
 * Intervals of the parameter of the line `origin + t·direction` that lie inside the boundaries, by the
 * even-odd rule: the crossings with all rings (also those of holes), sorted and joined in pairs. An edge
 * counts on one side of the line only (`> 0`), so that a vertex on the line does not make two crossings.
 */
function insideIntervals(rings: Position[][], origin: Position, direction: Position, normal: Position): number[][] {
  const crossings: number[] = [];
  for (const ring of rings) {
    for (let k = 0; k + 1 < ring.length; k++) {
      const [x1, y1] = ring[k];
      const [x2, y2] = ring[k + 1];
      const d1 = (x1 - origin[0]) * normal[0] + (y1 - origin[1]) * normal[1];
      const d2 = (x2 - origin[0]) * normal[0] + (y2 - origin[1]) * normal[1];
      if (d1 > 0 === d2 > 0) continue;
      const fraction = d1 / (d1 - d2);
      const x = x1 + (x2 - x1) * fraction;
      const y = y1 + (y2 - y1) * fraction;
      crossings.push((x - origin[0]) * direction[0] + (y - origin[1]) * direction[1]);
    }
  }
  crossings.sort((a, b) => a - b);
  const intervals: number[][] = [];
  for (let k = 0; k + 1 < crossings.length; k += 2) intervals.push([crossings[k], crossings[k + 1]]);
  return intervals;
}

/**
 * Dashes of the pattern over the interval `[from, to]` of a line: the rhythm starts at the base point of the
 * pattern line (t = 0) and repeats every pattern length.
 */
function dashIntervals(dashes: number[], from: number, to: number): number[][] {
  let patternLength = 0;
  for (const dash of dashes) patternLength += Math.abs(dash);
  if (patternLength < MINIMUM_LENGTH || !dashes.some((dash) => dash < 0)) return [[from, to]];
  const intervals: number[][] = [];
  let position = Math.floor(from / patternLength) * patternLength;
  while (position < to) {
    for (const dash of dashes) {
      const length = dash === 0 ? patternLength * DOT_LENGTH_PER_PATTERN : Math.abs(dash);
      if (dash >= 0) {
        const start = Math.max(position, from);
        const end = Math.min(position + length, to);
        if (end > start) intervals.push([start, end]);
      }
      position += Math.abs(dash);
    }
  }
  return intervals;
}

/**
 * Line segments of a pattern hatch: every family of pattern lines is repeated at its offset over the whole
 * extent of the boundaries, clipped to their inside (with holes) and cut into the dashes of the pattern.
 * `rings` are closed (the first point is repeated at the end); the result is in the units of the rings.
 * Returns undefined when the pattern is so dense that there would be more than 20 000 segments: the caller
 * then shows a plain tint instead.
 */
export function hatchPatternSegments(rings: Position[][], pattern: HatchPatternLine[]): Position[][] | undefined {
  const segments: Position[][] = [];
  if (!rings.some((ring) => ring.length > 0)) return segments;
  for (const line of pattern) {
    const angle = toRadians(line.angle);
    const direction = [Math.cos(angle), Math.sin(angle)];
    const normal = [-direction[1], direction[0]];
    const spacing = line.offset[0] * normal[0] + line.offset[1] * normal[1];
    if (Math.abs(spacing) < MINIMUM_LENGTH) continue;
    let lowest = Infinity;
    let highest = -Infinity;
    for (const ring of rings) {
      for (const [x, y] of ring) {
        const index = ((x - line.base[0]) * normal[0] + (y - line.base[1]) * normal[1]) / spacing;
        if (index < lowest) lowest = index;
        if (index > highest) highest = index;
      }
    }
    const first = Math.ceil(lowest);
    const last = Math.floor(highest);
    if (last - first + 1 > MAX_HATCH_SEGMENTS) return undefined;
    for (let k = first; k <= last; k++) {
      const origin = [line.base[0] + k * line.offset[0], line.base[1] + k * line.offset[1]];
      for (const [from, to] of insideIntervals(rings, origin, direction, normal)) {
        for (const [start, end] of dashIntervals(line.dashes, from, to)) {
          segments.push([
            [origin[0] + start * direction[0], origin[1] + start * direction[1]],
            [origin[0] + end * direction[0], origin[1] + end * direction[1]],
          ]);
          if (segments.length > MAX_HATCH_SEGMENTS) return undefined;
        }
      }
    }
  }
  return segments;
}
