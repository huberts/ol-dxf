import { toDegrees } from './geometry.js';
import type { DxfRecord } from './groups.js';
import type { Position, TextAlign } from './types.js';

/** Text of a leader: content with MTEXT formatting codes (the caller cleans it), anchor, height and rotation. */
export interface LeaderText {
  content: string;
  position: Position;
  height: number;
  /** Degrees, counter-clockwise from the X axis. */
  rotation: number;
  align: TextAlign;
}

/** An arrowhead of a leader: its tip and the neighbouring vertex, which gives the direction of the arrow. */
export interface LeaderArrow {
  tip: Position;
  from: Position;
}

/**
 * A leader in drawing units: polylines, arrowheads with their size (0: the object gives none) and an optional
 * text. The kind of arrowhead of a MULTILEADER is the handle of a block (342), or the arrowhead of the style
 * (handle 340) when the object does not override it (`arrowOverridden`); the caller resolves them. The kind
 * of arrowhead of a LEADER comes from its dimension style.
 */
export interface LeaderShape {
  lines: Position[][];
  arrows: LeaderArrow[];
  arrowSize: number;
  arrowHandle?: string;
  styleHandle?: string;
  arrowOverridden?: boolean;
  text?: LeaderText;
}

const ARROWHEAD_OVERRIDE_FLAG = 0x100;

const MULTILEADER_ALIGNS: Record<number, TextAlign> = { 1: 'left', 2: 'center', 3: 'right' };

/**
 * LEADER: vertices (10/20) from the arrowhead to the text, and an arrowhead at the first one unless code 71
 * turns it off. The size and kind of the arrowhead come from the dimension style (the caller gives the size).
 * A spline path (code 72) is drawn as a polyline, because the file has only its vertices. The annotation is
 * a separate MTEXT entity, drawn on its own.
 */
export function readLeader(record: DxfRecord, arrowSize: number): LeaderShape {
  const xs = record.numbers(10);
  const ys = record.numbers(20);
  const vertices: Position[] = xs.map((x, i) => [x, ys[i] ?? 0]);
  if (vertices.length < 2) return { lines: [], arrows: [], arrowSize };
  const arrows = record.text(71) === '0' ? [] : [{ tip: vertices[0], from: vertices[1] }];
  return { lines: [vertices], arrows, arrowSize };
}

/**
 * MULTILEADER (MLEADER). What is drawn is stored in nested sections, `CONTEXT_DATA{` (300/301), `LEADER{`
 * (302/303) and `LEADER_LINE{` (304/305), where the same codes mean different things, so the groups are read
 * in order with the current section as state. Every line is its vertices (from the arrowhead) ended with the
 * connection point of its branch, and the landing (dogleg) is a segment from that point along the dogleg
 * vector (11/21) of length 40. The text (304 in the context) stands at point 12/22, with height 41, direction
 * 13/23 and alignment 171. The arrowhead has the size from the context (140) or from the entity (42) and the
 * kind from the handle of its block (342); the leader style is handle 340, and bit 0x100 of the override
 * flags (90) says that the arrowhead of the object replaces the one of the style.
 * Block content (instead of a text) is skipped.
 */
export function readMultiLeader(record: DxfRecord): LeaderShape {
  type Section = 'entity' | 'context' | 'leader' | 'line';
  let section: Section = 'entity';
  const lines: Position[][] = [];
  const firstSegments: Position[][] = [];
  let branch: Position[][] = [];
  let line: Position[] = [];
  let connection: Position | undefined;
  let dogleg: Position = [0, 0];
  let doglegLength = 0;
  let content: string | undefined;
  const textPosition: Position = [0, 0];
  const textDirection: Position = [1, 0];
  let textHeight = 1;
  let align: TextAlign = 'left';
  let contextArrowSize: number | undefined;
  let entityArrowSize = 0;
  let arrowHandle: string | undefined;
  let styleHandle: string | undefined;
  let overrides = 0;

  for (let index = record.start; index < record.end; index++) {
    const code = record.codeAt(index);
    const value = record.valueAt(index);
    if (code === 300 && value === 'CONTEXT_DATA{') {
      section = 'context';
    } else if (code === 301) {
      section = 'entity';
    } else if (code === 302 && value === 'LEADER{') {
      section = 'leader';
      branch = [];
      connection = undefined;
      dogleg = [0, 0];
      doglegLength = 0;
    } else if (code === 303) {
      for (const vertices of branch) {
        const full = connection ? [...vertices, connection] : vertices;
        if (full.length > 1) {
          lines.push(full);
          firstSegments.push(full.slice(0, 2));
        }
      }
      if (connection && doglegLength > 0 && (dogleg[0] || dogleg[1])) {
        lines.push([connection, [connection[0] + dogleg[0] * doglegLength, connection[1] + dogleg[1] * doglegLength]]);
      }
      section = 'context';
    } else if (code === 304 && value === 'LEADER_LINE{') {
      section = 'line';
      line = [];
    } else if (code === 305) {
      branch.push(line);
      section = 'leader';
    } else {
      const parsed = Number.parseFloat(value);
      const number = Number.isFinite(parsed) ? parsed : 0;
      if (section === 'line') {
        if (code === 10) line.push([number, 0]);
        else if (code === 20 && line.length) line[line.length - 1][1] = number;
      } else if (section === 'leader') {
        if (code === 10) connection = [number, connection ? connection[1] : 0];
        else if (code === 20) connection = [connection ? connection[0] : 0, number];
        else if (code === 11) dogleg = [number, dogleg[1]];
        else if (code === 21) dogleg = [dogleg[0], number];
        else if (code === 40) doglegLength = number;
      } else if (section === 'context') {
        if (code === 304 && content === undefined) content = value;
        else if (code === 12) textPosition[0] = number;
        else if (code === 22) textPosition[1] = number;
        else if (code === 13) textDirection[0] = number;
        else if (code === 23) textDirection[1] = number;
        else if (code === 41) textHeight = number;
        else if (code === 140) contextArrowSize = number;
        else if (code === 171) align = MULTILEADER_ALIGNS[number] ?? 'left';
      } else if (code === 42) {
        entityArrowSize = number;
      } else if (code === 342) {
        arrowHandle = value;
      } else if (code === 340) {
        styleHandle = value;
      } else if (code === 90) {
        overrides = number;
      }
    }
  }

  const shape: LeaderShape = {
    lines,
    arrows: firstSegments.map(([tip, from]) => ({ tip, from })),
    arrowSize: contextArrowSize ?? entityArrowSize,
    arrowOverridden: (overrides & ARROWHEAD_OVERRIDE_FLAG) !== 0,
  };
  if (arrowHandle !== undefined) shape.arrowHandle = arrowHandle;
  if (styleHandle !== undefined) shape.styleHandle = styleHandle;
  if (content) {
    shape.text = {
      content,
      position: textPosition,
      height: textHeight,
      rotation: toDegrees(Math.atan2(textDirection[1], textDirection[0])),
      align,
    };
  }
  return shape;
}
