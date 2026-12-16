import type { Position } from 'ol-dxf';

/**
 * Affine transform `[a, b, c, d, e, f]`: x' = a·x + c·y + e, y' = b·x + d·y + f. It combines the position,
 * scale and rotation of block inserts (also nested ones) and of object coordinate systems.
 */
export type Affine = [number, number, number, number, number, number];

export const IDENTITY: Affine = [1, 0, 0, 1, 0, 0];

/** Transform that applies `inner` first and `outer` second. */
export function compose(outer: Affine, inner: Affine): Affine {
  return [
    outer[0] * inner[0] + outer[2] * inner[1],
    outer[1] * inner[0] + outer[3] * inner[1],
    outer[0] * inner[2] + outer[2] * inner[3],
    outer[1] * inner[2] + outer[3] * inner[3],
    outer[0] * inner[4] + outer[2] * inner[5] + outer[4],
    outer[1] * inner[4] + outer[3] * inner[5] + outer[5],
  ];
}

export function apply(m: Affine, point: Position): Position {
  return [m[0] * point[0] + m[2] * point[1] + m[4], m[1] * point[0] + m[3] * point[1] + m[5]];
}

export function applyAll(m: Affine, points: Position[]): Position[] {
  return m === IDENTITY ? points : points.map((point) => apply(m, point));
}

export function determinant(m: Affine): number {
  return m[0] * m[3] - m[1] * m[2];
}

/** Mean scale of a transform, used for widths and dash lengths. */
export function meanScale(m: Affine): number {
  return m === IDENTITY ? 1 : Math.sqrt(Math.abs(determinant(m)));
}

export function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

export function toDegrees(radians: number): number {
  return (radians * 180) / Math.PI;
}

/**
 * Points of a circular arc from `start` over `sweep` radians (positive is counter-clockwise), both ends
 * included. `circleSegments` is the number of segments of a full circle.
 */
export function arcPoints(
  center: Position,
  radius: number,
  start: number,
  sweep: number,
  circleSegments: number,
): Position[] {
  const segments = Math.max(1, Math.ceil((Math.abs(sweep) / (2 * Math.PI)) * circleSegments));
  const points: Position[] = [];
  for (let k = 0; k <= segments; k++) {
    const angle = start + (sweep * k) / segments;
    points.push([center[0] + radius * Math.cos(angle), center[1] + radius * Math.sin(angle)]);
  }
  return points;
}

/** Counter-clockwise sweep in radians from one angle to another, both in degrees; equal angles make a full turn. */
export function sweepBetween(startDegrees: number, endDegrees: number): number {
  let sweep = (endDegrees - startDegrees) % 360;
  if (sweep <= 0) sweep += 360;
  return toRadians(sweep);
}

/**
 * Points of an elliptic arc. `major` is the end of the major axis relative to the centre, `ratio` the length
 * of the minor axis relative to the major one; `start` and `sweep` are parameters of the ellipse in radians.
 */
export function ellipsePoints(
  center: Position,
  major: Position,
  ratio: number,
  start: number,
  sweep: number,
  circleSegments: number,
): Position[] {
  const segments = Math.max(1, Math.ceil((Math.abs(sweep) / (2 * Math.PI)) * circleSegments));
  const minor = [-major[1] * ratio, major[0] * ratio];
  const points: Position[] = [];
  for (let k = 0; k <= segments; k++) {
    const angle = start + (sweep * k) / segments;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    points.push([center[0] + major[0] * cos + minor[0] * sin, center[1] + major[1] * cos + minor[1] * sin]);
  }
  return points;
}

/** A polyline vertex; `bulge` describes the arc to the next vertex (0 for a straight segment). */
export interface BulgeVertex {
  point: Position;
  bulge: number;
}

/**
 * Intermediate points of the arc between two polyline vertices (the ends are not included). The bulge is
 * the tangent of a quarter of the included angle, positive when the arc goes counter-clockwise.
 */
function bulgeArc(from: Position, to: Position, bulge: number, circleSegments: number): Position[] {
  const dx = to[0] - from[0];
  const dy = to[1] - from[1];
  const chord = Math.hypot(dx, dy);
  if (chord === 0) return [];
  const sweep = 4 * Math.atan(bulge);
  // signed distance from the middle of the chord to the centre, along the left normal of the chord
  const offset = chord / 2 / Math.tan(sweep / 2);
  const center = [(from[0] + to[0]) / 2 - (dy / chord) * offset, (from[1] + to[1]) / 2 + (dx / chord) * offset];
  const radius = Math.hypot(from[0] - center[0], from[1] - center[1]);
  const start = Math.atan2(from[1] - center[1], from[0] - center[0]);
  return arcPoints(center, radius, start, sweep, circleSegments).slice(1, -1);
}

/** Points of a polyline whose segments may be arcs. For a closed one the first point is not repeated. */
export function bulgedPolyline(vertices: BulgeVertex[], closed: boolean, circleSegments: number): Position[] {
  const points: Position[] = [];
  const count = vertices.length;
  for (let k = 0; k < count; k++) {
    const vertex = vertices[k];
    points.push(vertex.point);
    const isLast = k === count - 1;
    if (vertex.bulge === 0 || (isLast && !closed)) continue;
    const next = vertices[isLast ? 0 : k + 1];
    for (const point of bulgeArc(vertex.point, next.point, vertex.bulge, circleSegments)) points.push(point);
  }
  return points;
}

const ARBITRARY_AXIS_LIMIT = 1 / 64;

function normalize(vector: number[]): number[] {
  const length = Math.hypot(vector[0], vector[1], vector[2]);
  return [vector[0] / length, vector[1] / length, vector[2] / length];
}

/**
 * Transform from the object coordinate system (OCS) of an entity to world coordinates, projected to the XY
 * plane. The OCS is derived from the extrusion direction with the "arbitrary axis algorithm" of the DXF
 * specification. The usual direction (0, 0, 1) is the world system; (0, 0, -1), written by CAD programs
 * for mirrored objects, flips the X axis.
 */
export function ocsTransform(extrusion: number[], elevation: number): Affine {
  if (extrusion[0] === 0 && extrusion[1] === 0 && extrusion[2] > 0) return IDENTITY;
  const length = Math.hypot(extrusion[0], extrusion[1], extrusion[2]);
  if (!Number.isFinite(length) || length === 0) return IDENTITY;
  const [nx, ny, nz] = normalize(extrusion);
  const axisX =
    Math.abs(nx) < ARBITRARY_AXIS_LIMIT && Math.abs(ny) < ARBITRARY_AXIS_LIMIT
      ? normalize([nz, 0, -nx])
      : normalize([-ny, nx, 0]);
  const axisY = normalize([
    ny * axisX[2] - nz * axisX[1],
    nz * axisX[0] - nx * axisX[2],
    nx * axisX[1] - ny * axisX[0],
  ]);
  return [axisX[0], axisX[1], axisY[0], axisY[1], nx * elevation, ny * elevation];
}

/** Area of a closed ring (absolute value). */
export function ringArea(ring: Position[]): number {
  let area = 0;
  for (let k = 0, j = ring.length - 1; k < ring.length; j = k++) {
    area += ring[j][0] * ring[k][1] - ring[k][0] * ring[j][1];
  }
  return Math.abs(area / 2);
}

/** Even-odd test whether a point lies inside a ring. */
export function ringContains(ring: Position[], point: Position): boolean {
  const [x, y] = point;
  let inside = false;
  for (let k = 0, j = ring.length - 1; k < ring.length; j = k++) {
    const [xk, yk] = ring[k];
    const [xj, yj] = ring[j];
    if (yk > y !== yj > y && x < ((xj - xk) * (y - yk)) / (yj - yk) + xk) inside = !inside;
  }
  return inside;
}

/**
 * Groups boundary rings into polygons with holes by the even-odd rule, the default hatch style of CAD
 * programs: a ring inside an odd number of other rings is a hole of the smallest ring around it, a ring
 * inside an even number starts a new filled island.
 */
export function ringsToPolygons(rings: Position[][]): Position[][][] {
  const bySize = rings.map((ring) => ({ ring, area: ringArea(ring) })).sort((a, b) => b.area - a.area);
  const placed: { ring: Position[]; depth: number; polygon: number }[] = [];
  const polygons: Position[][][] = [];
  for (const { ring } of bySize) {
    // rings are placed from the largest, so the last placed ring that contains this one is its direct parent
    let parent: (typeof placed)[number] | undefined;
    for (let k = placed.length - 1; k >= 0 && !parent; k--) {
      if (ringContains(placed[k].ring, ring[0])) parent = placed[k];
    }
    const depth = parent ? parent.depth + 1 : 0;
    if (parent && depth % 2 === 1) {
      polygons[parent.polygon].push(ring);
      placed.push({ ring, depth, polygon: parent.polygon });
    } else {
      polygons.push([ring]);
      placed.push({ ring, depth, polygon: polygons.length - 1 });
    }
  }
  return polygons;
}
