import type { DxfMessage } from './i18n/index.js';

/** Red, green and blue, each 0–255. */
export type Rgb = [number, number, number];

/** `[x, y]` in drawing units, exactly as stored in the file (or with swapped axes when `swapXY` is set). */
export type Position = number[];

/** `[minX, minY, maxX, maxY]`. */
export type Extent = [number, number, number, number];

/** Content of a DXF file: text, or bytes that are decoded with the code page of the drawing. */
export type DxfInput = string | ArrayBuffer | ArrayBufferView;

export interface ParseOptions {
  /**
   * Forces the text encoding of a binary input (any `TextDecoder` label, e.g. `windows-1250`). By default it is
   * taken from the file: UTF-8 since AutoCAD 2007, otherwise the code page of the drawing (`$DWGCODEPAGE`).
   */
  encoding?: string;
  /** Swap the axes of every coordinate, for drawings that store northing in X and easting in Y. */
  swapXY?: boolean;
  /** Language of error and warning messages; defaults to the one set with `setLocale()` (initially Polish). */
  locale?: string;
  /**
   * Colour that replaces AutoCAD colour 7, which is black on a light background and white on a dark one.
   * Defaults to black.
   */
  foregroundColor?: Rgb;
  /** Number of segments that approximate a full circle (arcs get a proportional part). Defaults to 72. */
  circleSegments?: number;
}

/** A layer of the drawing (a record of the LAYER table, or a layer that is only referenced by objects). */
export interface DxfLayer {
  name: string;
  color: Rgb;
  /** Name of the line type of the layer, upper case. */
  lineType: string;
  /** Line weight in millimetres; undefined when the layer uses the default one. */
  lineWeight?: number;
  /** False for layers that are turned off or frozen, and for the non-plotting `Defpoints` layer. */
  visible: boolean;
  /** Number of shapes on the layer. */
  shapeCount: number;
}

/** Appearance and origin shared by all shapes; everything is already resolved (no "by layer" / "by block"). */
export interface DxfShapeBase {
  /** Layer the shape is drawn on. Content of a block that lies on layer `0` is on the layer of its insert. */
  layer: string;
  color: Rgb;
  /** Type of the DXF entity the shape comes from, e.g. `LWPOLYLINE`. */
  entity: string;
  /** Handle of the top-level entity; all shapes of one block insert share the handle of the INSERT. */
  handle?: string;
  /** Name of the outermost block when the shape comes from a block insert. */
  block?: string;
  /** Dash pattern in drawing units (dash, gap, dash, gap...); undefined for a continuous line. */
  lineDash?: number[];
  /** Line weight in millimetres; undefined for the default weight. */
  lineWeight?: number;
}

export interface DxfPoint extends DxfShapeBase {
  type: 'point';
  position: Position;
  /**
   * Text attached to the point in its extended data, e.g. the number of a survey point. It is not a text of
   * the drawing: it has no height or rotation, so it is meant to be shown next to the point at a fixed size.
   */
  label?: string;
}

/**
 * A polyline; lines, arcs, circles, ellipses and splines are polylines too (curves are approximated with
 * short segments).
 */
export interface DxfPolyline extends DxfShapeBase {
  type: 'polyline';
  points: Position[];
  /** A closed polyline has a segment from the last point back to the first one (the point is not repeated). */
  closed: boolean;
  /** Constant width of the polyline in drawing units, when it has one. */
  width?: number;
}

/**
 * Several open polylines that make one object: the lines of a pattern hatch, the visible edges of a 3D face,
 * the lines of a leader. One shape instead of thousands keeps large hatches light.
 */
export interface DxfLines extends DxfShapeBase {
  type: 'lines';
  lines: Position[][];
  /**
   * True for the lines of a pattern hatch. The rhythm of the pattern is already in the segments, so they are
   * drawn thin and continuous, and under the other objects as fills are.
   */
  hatch?: boolean;
  /** Name of the hatch pattern, for hatch lines. */
  pattern?: string;
  /** Constant width of the lines in drawing units, when they have one. */
  width?: number;
}

/**
 * A filled area: polygons, each made of an outer ring followed by its holes; rings are closed. Besides
 * hatches these are SOLID and TRACE entities, filled arrowheads and polylines of variable width.
 */
export interface DxfPolygon extends DxfShapeBase {
  type: 'polygon';
  polygons: Position[][][];
  /**
   * `solid` is a full fill. `pattern` is a pattern hatch that could not be drawn line by line (the pattern
   * is too dense or the file does not define it); it should be drawn lighter than a solid one.
   */
  fill: 'solid' | 'pattern';
  /** Name of the hatch pattern, for pattern fills. */
  pattern?: string;
}

export type TextAlign = 'left' | 'center' | 'right';
export type TextBaseline = 'alphabetic' | 'bottom' | 'middle' | 'top';

export interface DxfText extends DxfShapeBase {
  type: 'text';
  /** Anchor point; `align` and `baseline` say which point of the text it is. */
  position: Position;
  /** Text content; lines are separated with `\n`. */
  text: string;
  /** Height of capital letters in drawing units. */
  height: number;
  /** Rotation in degrees, counter-clockwise from the X axis. */
  rotation: number;
  align: TextAlign;
  baseline: TextBaseline;
}

export type DxfShape = DxfPoint | DxfPolyline | DxfLines | DxfPolygon | DxfText;

/** A drawing reduced to simple shapes in world coordinates: blocks are expanded and styles are resolved. */
export interface DxfDrawing {
  /** DXF version from the header, e.g. `AC1018`. */
  version?: string;
  /** Code page from the header, e.g. `ANSI_1250`. */
  codePage?: string;
  layers: DxfLayer[];
  /** Shapes in drawing order. */
  shapes: DxfShape[];
  /** Extent of all shapes; null when there are none. */
  extent: Extent | null;
  /** Problems that did not stop the conversion, e.g. skipped objects of unsupported types. */
  warnings: DxfMessage[];
}
