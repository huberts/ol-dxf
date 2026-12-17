import { arcPoints, bulgedPolyline, ellipsePoints, splinePoints, sweepBetween, toRadians } from './geometry.js';
import type { DxfRecord } from './groups.js';
import type { Position } from './types.js';

const POLYLINE_PATH_FLAG = 2;

const LINE_EDGE = 1;
const CIRCULAR_ARC_EDGE = 2;
const ELLIPTIC_ARC_EDGE = 3;
const SPLINE_EDGE = 4;

/** Ends of consecutive edges computed from arcs differ by rounding errors. */
const POINT_TOLERANCE = 1e-6;

function samePoint(a: Position, b: Position): boolean {
  return Math.abs(a[0] - b[0]) < POINT_TOLERANCE && Math.abs(a[1] - b[1]) < POINT_TOLERANCE;
}

function append(target: Position[], points: Position[]): void {
  for (const point of points) {
    const last = target[target.length - 1];
    if (!last || !samePoint(last, point)) target.push(point);
  }
}

/**
 * Boundary paths of a HATCH as closed rings (the first point is repeated at the end).
 *
 * Group codes of a hatch mean different things in different places (10/20 is the elevation point, a vertex
 * or a centre), so the boundary data is read sequentially, starting after the number of paths (code 91).
 * Every path starts with code 92; reading re-synchronises there, so an unknown fragment of one path does
 * not break the following ones. A path is a polyline (with arcs from bulges) or a chain of edges: lines,
 * circular arcs, elliptic arcs and splines. A spline edge is computed from its knots and control points; one
 * stored only as fit points is approximated by the polyline through them.
 */
export function readHatchBoundaries(record: DxfRecord, circleSegments: number): Position[][] {
  const countIndex = record.indexOf(91);
  if (countIndex < 0) return [];
  const pathCount = Number.parseInt(record.valueAt(countIndex), 10) || 0;
  let cursor = countIndex + 1;

  const peek = (code: number) => record.codeAt(cursor) === code;
  const read = (code: number, fallback = 0) => {
    if (!peek(code)) return fallback;
    const value = Number.parseFloat(record.valueAt(cursor++));
    return Number.isFinite(value) ? value : fallback;
  };
  const readPoint = (xCode: number, yCode: number): Position => [read(xCode), read(yCode)];

  const readPolylinePath = (): Position[] => {
    const hasBulge = read(72) !== 0;
    read(73);
    const count = read(93);
    const vertices = [];
    for (let k = 0; k < count; k++) vertices.push({ point: readPoint(10, 20), bulge: hasBulge ? read(42) : 0 });
    return bulgedPolyline(vertices, true, circleSegments);
  };

  /** Angles of clockwise arcs are stored mirrored about the X axis. */
  const readSweep = (): { start: number; sweep: number } => {
    const start = read(50);
    const end = read(51);
    const counterClockwise = read(73, 1) !== 0;
    return counterClockwise
      ? { start: toRadians(start), sweep: sweepBetween(start, end) }
      : { start: toRadians(-start), sweep: -sweepBetween(start, end) };
  };

  const readArcEdge = (): Position[] => {
    const center = readPoint(10, 20);
    const radius = read(40);
    const { start, sweep } = readSweep();
    return arcPoints(center, radius, start, sweep, circleSegments);
  };

  const readEllipseEdge = (): Position[] => {
    const center = readPoint(10, 20);
    const major = readPoint(11, 21);
    const ratio = read(40);
    const { start, sweep } = readSweep();
    return ellipsePoints(center, major, ratio, start, sweep, circleSegments);
  };

  const readSplineEdge = (): Position[] => {
    const degree = read(94);
    const rational = read(73) !== 0;
    read(74);
    const knotCount = read(95);
    const controlCount = read(96);
    const knots: number[] = [];
    for (let k = 0; k < knotCount; k++) knots.push(read(40));
    const controls: Position[] = [];
    const weights: number[] = [];
    for (let k = 0; k < controlCount; k++) {
      controls.push(readPoint(10, 20));
      // a weight follows its control point; some programs write all weights after all points instead
      if (rational && peek(42)) weights.push(read(42, 1));
    }
    while (rational && weights.length < controlCount && peek(42)) weights.push(read(42, 1));
    const fitCount = read(97);
    const fits: Position[] = [];
    for (let k = 0; k < fitCount && peek(11); k++) fits.push(readPoint(11, 21));
    if (peek(12)) readPoint(12, 22);
    if (peek(13)) readPoint(13, 23);
    return controls.length > degree ? splinePoints(degree, knots, controls, weights) : fits;
  };

  const readEdgePath = (): Position[] => {
    const points: Position[] = [];
    const edgeCount = read(93);
    for (let edge = 0; edge < edgeCount; edge++) {
      const type = read(72);
      if (type === LINE_EDGE) append(points, [readPoint(10, 20), readPoint(11, 21)]);
      else if (type === CIRCULAR_ARC_EDGE) append(points, readArcEdge());
      else if (type === ELLIPTIC_ARC_EDGE) append(points, readEllipseEdge());
      else if (type === SPLINE_EDGE) append(points, readSplineEdge());
      else break;
    }
    return points;
  };

  const rings: Position[][] = [];
  for (let path = 0; path < pathCount; path++) {
    while (cursor < record.end && !peek(92)) cursor++;
    if (cursor >= record.end) break;
    const flags = read(92);
    const points: Position[] = [];
    append(points, (flags & POLYLINE_PATH_FLAG) !== 0 ? readPolylinePath() : readEdgePath());
    if (points.length > 1 && samePoint(points[0], points[points.length - 1])) points.pop();
    if (points.length < 3) continue;
    points.push([points[0][0], points[0][1]]);
    rings.push(points);
  }
  return rings;
}
