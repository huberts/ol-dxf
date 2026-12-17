import { arcPoints } from './geometry.js';
import type { Affine } from './geometry.js';
import type { Position } from './types.js';

/** An arrowhead in unit size: filled polygons (closed rings), lines and their width (0 or undefined: thin). */
export interface ArrowShape {
  filled: Position[][];
  lines: Position[][];
  width?: number;
}

/** Width of an architectural tick, as in the `_ArchTick` block of AutoCAD (a polyline of constant width). */
const ARCH_TICK_WIDTH = 0.15;

const CIRCLE_SEGMENTS = 36;
/** Arcs of the integral sign use the same step as a circle of 72 segments. */
const ARC_SEGMENTS = 72;
const CLOSED_FILLED = 'CLOSEDFILLED';

function circle(radius: number): Position[] {
  return arcPoints([0, 0], radius, 0, 2 * Math.PI, CIRCLE_SEGMENTS);
}

function square(half: number): Position[] {
  return [
    [-half, -half],
    [half, -half],
    [half, half],
    [-half, half],
    [-half, -half],
  ];
}

const TRIANGLE: Position[] = [
  [0, 0],
  [-1, -1 / 6],
  [-1, 1 / 6],
  [0, 0],
];
const DATUM: Position[] = [
  [0, 0.5],
  [-1, 0],
  [0, -0.5],
  [0, 0.5],
];
const OBLIQUE: Position[] = [
  [-0.5, -0.5],
  [0.5, 0.5],
];
const open = (halfWidth: number, length = 1): Position[] => [
  [-length, halfWidth],
  [0, 0],
  [-length, -halfWidth],
];
const INTEGRAL: Position[] = [
  ...arcPoints([-0.45, 0], 0.45, 1.5 * Math.PI, 0.5 * Math.PI, ARC_SEGMENTS),
  ...arcPoints([0.45, 0], 0.45, Math.PI, -0.5 * Math.PI, ARC_SEGMENTS).slice(1),
];

/**
 * Arrowheads built into CAD programs, by the names of their blocks (e.g. `_Oblique`), in unit size, with the
 * tip at the origin and the shaft along the negative X axis: the way they are in the blocks that AutoCAD adds
 * to a file. They are used when the file has no block of the arrowhead; an empty name is the default closed
 * filled arrow.
 */
const BUILT_IN_ARROWS: Record<string, ArrowShape> = {
  [CLOSED_FILLED]: { filled: [TRIANGLE], lines: [] },
  CLOSEDBLANK: { filled: [], lines: [TRIANGLE] },
  CLOSED: { filled: [], lines: [TRIANGLE] },
  OPEN: { filled: [], lines: [open(1 / 6)] },
  OPEN30: { filled: [], lines: [open(Math.tan(Math.PI / 12))] },
  OPEN90: { filled: [], lines: [open(0.5, 0.5)] },
  DOT: { filled: [circle(0.25)], lines: [] },
  DOTSMALL: { filled: [circle(0.125)], lines: [] },
  DOTBLANK: { filled: [], lines: [circle(0.25)] },
  SMALL: { filled: [], lines: [circle(0.125)] },
  ORIGIN: { filled: [], lines: [circle(0.5)] },
  ORIGIN2: { filled: [], lines: [circle(0.5), circle(0.25)] },
  OBLIQUE: { filled: [], lines: [OBLIQUE] },
  ARCHTICK: { filled: [], lines: [OBLIQUE], width: ARCH_TICK_WIDTH },
  BOXFILLED: { filled: [square(0.5)], lines: [] },
  BOXBLANK: { filled: [], lines: [square(0.5)] },
  DATUMFILLED: { filled: [DATUM], lines: [] },
  DATUMBLANK: { filled: [], lines: [DATUM] },
  INTEGRAL: { filled: [], lines: [INTEGRAL] },
  NONE: { filled: [], lines: [] },
};

/** Name of an arrowhead without letter case and the leading underscore CAD writes it with (`_ArchTick` → `ARCHTICK`). */
export function arrowKey(name: string): string {
  return name.replace(/^_/, '').toUpperCase() || CLOSED_FILLED;
}

/**
 * Shape of a built-in arrowhead. An unknown name (e.g. a custom block that is missing in the file) gives the
 * closed filled arrow.
 */
export function builtInArrow(name: string): ArrowShape {
  return BUILT_IN_ARROWS[arrowKey(name)] ?? BUILT_IN_ARROWS[CLOSED_FILLED];
}

/**
 * Places a unit arrowhead at the end of a line: moved to `tip`, turned along the direction from `from` to
 * `tip` and scaled by `size`. Undefined when the points are the same or the size is not positive.
 */
export function arrowTransform(tip: Position, from: Position, size: number): Affine | undefined {
  const length = Math.hypot(tip[0] - from[0], tip[1] - from[1]);
  if (length === 0 || !(size > 0)) return undefined;
  const cos = ((tip[0] - from[0]) / length) * size;
  const sin = ((tip[1] - from[1]) / length) * size;
  return [cos, sin, -sin, cos, tip[0], tip[1]];
}
