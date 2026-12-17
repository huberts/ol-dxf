import { arrowTransform, builtInArrow } from './arrow.js';
import { ACI_BY_BLOCK, ACI_BY_LAYER, ACI_FOREGROUND, aciColor, trueColor } from './colors.js';
import { decodeDxf } from './decode.js';
import { DxfError } from './errors.js';
import {
  IDENTITY,
  apply,
  applyAll,
  arcPoints,
  bulgedPolyline,
  compose,
  determinant,
  ellipsePoints,
  meanScale,
  ocsTransform,
  ringsToPolygons,
  splinePoints,
  sweepBetween,
  sweepBetweenRadians,
  toDegrees,
  toRadians,
  widePolylineOutline,
} from './geometry.js';
import type { Affine, WideVertex } from './geometry.js';
import { readGroups, readSections } from './groups.js';
import type { DxfRecord } from './groups.js';
import { hatchPatternSegments, readHatchPattern } from './hatch-pattern.js';
import { readHatchBoundaries } from './hatch.js';
import { createMessage } from './i18n/index.js';
import type { DxfMessage, MessageKey } from './i18n/index.js';
import { readLeader, readMultiLeader } from './leader.js';
import type { LeaderShape } from './leader.js';
import { decodeSpecialCharacters, plainMText } from './text.js';
import type {
  DxfDrawing,
  DxfInput,
  DxfLayer,
  DxfShape,
  DxfShapeBase,
  Extent,
  ParseOptions,
  Position,
  Rgb,
  TextAlign,
  TextBaseline,
} from './types.js';

const CONTINUOUS = 'CONTINUOUS';
const BY_LAYER = 'BYLAYER';
const BY_BLOCK = 'BYBLOCK';
const LINE_WEIGHT_BY_LAYER = -1;
const LINE_WEIGHT_BY_BLOCK = -2;
const LINE_WEIGHT_DEFAULT = -3;
/** Dimension definition points live on this layer; CAD programs show but never plot it. */
const DEFINITION_POINTS_LAYER = 'DEFPOINTS';
const MAX_BLOCK_DEPTH = 16;
const DEFAULT_CIRCLE_SEGMENTS = 72;

/** Records that are not drawable objects and are not worth a warning. */
const SILENTLY_IGNORED = new Set(['VIEWPORT', 'ATTDEF', 'VERTEX', 'SEQEND', 'ATTRIB', 'ENDBLK', 'BLOCK']);

/** Entities whose coordinates are stored in an object coordinate system. */
const OCS_ENTITIES = new Set(['ARC', 'CIRCLE', 'LWPOLYLINE', 'POLYLINE', 'HATCH', 'SOLID', 'TRACE', 'TEXT', 'INSERT', 'ATTRIB']);

interface LayerRecord {
  name: string;
  color: Rgb;
  lineType: string;
  /** Hundredths of a millimetre, or a negative "default" marker. */
  lineWeight: number;
  visible: boolean;
}

/** Resolved appearance of an entity; for an INSERT it is what "by block" content of the block inherits. */
interface Appearance {
  layer: string;
  color: Rgb;
  lineType: string;
  lineWeight: number;
}

interface Block {
  name: string;
  base: Position;
  entities: DxfRecord[];
}

interface Label {
  position: Position;
  text: string;
  height: number;
  rotation: number;
  align: TextAlign;
  baseline: TextBaseline;
}

/** Where the entities being converted are: inside which insert, under which transform. */
interface Scope {
  transform: Affine;
  /** Appearance of the insert whose block is being expanded. */
  insert?: Appearance;
  depth: number;
  /** Name of the outermost block and handle of the top-level entity. */
  block?: string;
  handle?: string;
}

/**
 * Dash pattern of an LTYPE record (codes 49: positive is a dash, negative a gap, zero a dot) as alternating
 * dash and gap lengths that start with a dash, in drawing units. A pattern without gaps is a continuous
 * line (undefined). Shapes and texts of complex line types are ignored: only the rhythm of dashes is kept.
 */
export function dashPattern(elements: number[]): number[] | undefined {
  const segments: { dash: boolean; length: number }[] = [];
  for (const element of elements) {
    if (!Number.isFinite(element)) continue;
    const dash = element >= 0;
    const last = segments[segments.length - 1];
    if (last && last.dash === dash) last.length += Math.abs(element);
    else segments.push({ dash, length: Math.abs(element) });
  }
  if (!segments.some((segment) => !segment.dash && segment.length > 0)) return undefined;
  // a canvas dash array starts with a dash: move a leading gap to the end
  if (!segments[0].dash) segments.push(segments.shift()!);
  // ...and has an even number of elements: a trailing dash joins the first one of the next repetition
  const last = segments[segments.length - 1];
  if (last.dash && segments.length > 1) {
    segments[0].length += last.length;
    segments.pop();
  }
  return segments.map((segment) => segment.length);
}

const TEXT_ALIGNS: Record<number, TextAlign> = { 0: 'left', 1: 'center', 2: 'right', 4: 'center' };
const TEXT_BASELINES: Record<number, TextBaseline> = { 0: 'alphabetic', 1: 'bottom', 2: 'middle', 3: 'top' };
const MTEXT_ALIGNS: TextAlign[] = ['left', 'center', 'right'];
const MTEXT_BASELINES: TextBaseline[] = ['top', 'middle', 'bottom'];
const MIRRORED_ALIGNS: Record<TextAlign, TextAlign> = { left: 'right', center: 'center', right: 'left' };
const TEXT_ALIGNED = 3;
const TEXT_MIDDLE = 4;
const TEXT_FIT = 5;

function point(record: DxfRecord, xCode: number, yCode: number): Position {
  return [record.number(xCode), record.number(yCode)];
}

/**
 * Label of a TEXT (or of an ATTRIB, which keeps the vertical alignment in code 74 instead of 73). The text
 * is anchored at the insertion point (10/20) or, with any alignment other than "left, baseline", at the
 * alignment point (11/21). "Aligned" and "fit" texts are stretched between both points: they start at the
 * first one and run towards the second.
 */
function textLabel(record: DxfRecord, verticalCode: number): Label | undefined {
  const text = decodeSpecialCharacters(record.text(1) ?? '');
  if (!text.trim()) return undefined;
  const horizontal = record.number(72);
  const vertical = record.number(verticalCode);
  const start = point(record, 10, 20);
  const hasSecondPoint = record.has(11);
  let rotation = record.number(50);
  if (horizontal === TEXT_ALIGNED || horizontal === TEXT_FIT) {
    const end = point(record, 11, 21);
    if (hasSecondPoint && (end[0] !== start[0] || end[1] !== start[1])) {
      rotation = toDegrees(Math.atan2(end[1] - start[1], end[0] - start[0]));
    }
    return { position: start, text, height: record.number(40, 1), rotation, align: 'left', baseline: 'alphabetic' };
  }
  const usesAlignmentPoint = hasSecondPoint && (horizontal !== 0 || vertical !== 0);
  return {
    position: usesAlignmentPoint ? point(record, 11, 21) : start,
    text,
    height: record.number(40, 1),
    rotation,
    align: TEXT_ALIGNS[horizontal] ?? 'left',
    baseline: horizontal === TEXT_MIDDLE ? 'middle' : (TEXT_BASELINES[vertical] ?? 'alphabetic'),
  };
}

/**
 * Label of an MTEXT: content from codes 3 (leading chunks) and 1 (the last one), anchor from the attachment
 * point (71: 1–9, top left to bottom right), rotation from the direction vector (11/21) or from code 50.
 * Code 50 is read as degrees: the DXF reference says radians, but that is not what CAD programs write.
 */
function mtextLabel(record: DxfRecord): Label | undefined {
  const content = record.texts(3).join('') + (record.text(1) ?? '');
  const text = decodeSpecialCharacters(plainMText(content));
  if (!text.trim()) return undefined;
  const attachment = Math.min(Math.max(Math.round(record.number(71, 1)), 1), 9) - 1;
  return {
    position: point(record, 10, 20),
    text,
    height: record.number(40, 1),
    rotation: record.has(11) ? toDegrees(Math.atan2(record.number(21), record.number(11))) : record.number(50),
    align: MTEXT_ALIGNS[attachment % 3],
    baseline: MTEXT_BASELINES[Math.floor(attachment / 3)],
  };
}

function normalizeDegrees(degrees: number): number {
  const normalized = degrees % 360;
  return normalized > 180 ? normalized - 360 : normalized <= -180 ? normalized + 360 : normalized;
}

/**
 * A label under the transform of a block insert or of an object coordinate system: the height grows with
 * the scale across the baseline and the rotation follows the transformed baseline. Maps cannot draw mirrored
 * text, so a mirrored label is turned by 180° with a flipped alignment: it covers the same place as in CAD
 * but stays readable.
 */
function transformLabel(label: Label, m: Affine): Label {
  if (m === IDENTITY) return label;
  const angle = toRadians(label.rotation);
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const along = [m[0] * cos + m[2] * sin, m[1] * cos + m[3] * sin];
  const across = [-m[0] * sin + m[2] * cos, -m[1] * sin + m[3] * cos];
  const mirrored = determinant(m) < 0;
  const rotation = toDegrees(Math.atan2(along[1], along[0]));
  return {
    ...label,
    position: apply(m, label.position),
    height: label.height * Math.hypot(across[0], across[1]),
    rotation: normalizeDegrees(mirrored ? rotation + 180 : rotation),
    align: mirrored ? MIRRORED_ALIGNS[label.align] : label.align,
  };
}

/**
 * Vertices of an LWPOLYLINE: codes 10/20 repeat for every vertex, and an optional bulge (42) and optional
 * widths (40/41) follow their vertex. A vertex without widths has the constant width of the polyline (43).
 */
function lightweightVertices(record: DxfRecord): WideVertex[] {
  const vertices: WideVertex[] = [];
  const width = record.number(43);
  for (let index = record.start; index < record.end; index++) {
    const code = record.codeAt(index);
    if (code !== 10 && code !== 20 && code !== 42 && code !== 40 && code !== 41) continue;
    const parsed = Number.parseFloat(record.valueAt(index));
    const value = Number.isFinite(parsed) ? parsed : 0;
    const last = vertices[vertices.length - 1];
    if (code === 10) vertices.push({ point: [value, 0], bulge: 0, startWidth: width, endWidth: width });
    else if (!last) continue;
    else if (code === 20) last.point[1] = value;
    else if (code === 42) last.bulge = value;
    else if (code === 40) last.startWidth = value;
    else last.endWidth = value;
  }
  return vertices;
}

/**
 * Label of a point from its extended data: the first non-empty text (1000) of an application other than
 * `ACAD`. Some surveying programs store the number of a point this way; the data of `ACAD` are style
 * overrides, not a description of the object.
 */
function pointLabel(record: DxfRecord): string | undefined {
  let application: string | undefined;
  for (let index = record.indexOf(1001); index >= 0 && index < record.end; index++) {
    const code = record.codeAt(index);
    if (code === 1001) application = record.valueAt(index).toUpperCase();
    else if (code === 1000 && application && application !== 'ACAD') {
      const text = record.valueAt(index).trim();
      if (text) return text;
    }
  }
  return undefined;
}

/** How the header says dimension values are written: text height with the dimension scale, decimal places and separator. */
interface DimensionFormat {
  textHeight: number;
  decimals: number;
  separator: string;
}

/**
 * Text of a dimension that has no block: the measured value (42) written as the header says, or the override
 * text (1), in which `<>` stands for the value and a single space means a dimension without a text. It stands
 * at the middle point of the text (11/21), rotated by code 53 or by the angle of the dimension line (50).
 */
function dimensionLabel(record: DxfRecord, format: DimensionFormat): Label | undefined {
  const override = record.text(1) ?? '';
  if (override === ' ') return undefined;
  const measurement = record.number(42, Number.NaN);
  const value = Number.isFinite(measurement) ? measurement.toFixed(format.decimals).replace('.', format.separator) : '';
  const text = decodeSpecialCharacters(plainMText(override ? override.replace('<>', value) : value));
  if (!text.trim()) return undefined;
  return {
    position: point(record, 11, 21),
    text,
    height: format.textHeight,
    rotation: record.has(53) ? record.number(53) : record.number(50),
    align: 'center',
    baseline: 'middle',
  };
}

/** Arrowhead of a leader from a dimension style or its override: handle of the block (DIMLDRBLK), size, scale. */
interface LeaderArrowStyle {
  arrowHandle?: string;
  arrowSize?: number;
  scale?: number;
}

/**
 * Overrides of the dimension style in the extended data of an entity (`1000 DSTYLE`, then pairs of `1070`
 * with the number of a variable and its value): the arrowhead of a leader (341, a handle in 1005), the size
 * of the arrowhead (41) and the dimension scale (40, both in 1040).
 */
function leaderArrowOverrides(record: DxfRecord): LeaderArrowStyle {
  const overrides: LeaderArrowStyle = {};
  let index = record.indexOf(1000);
  while (index >= 0 && record.valueAt(index) !== 'DSTYLE') index = record.indexOf(1000, index + 1);
  if (index < 0) return overrides;
  for (let k = index + 1; k + 1 < record.end; k++) {
    if (record.codeAt(k) !== 1070) continue;
    const variable = record.valueAt(k);
    const code = record.codeAt(k + 1);
    const value = Number.parseFloat(record.valueAt(k + 1));
    if (variable === '341' && code === 1005) overrides.arrowHandle = record.valueAt(k + 1);
    else if (variable === '41' && code === 1040) overrides.arrowSize = value;
    else if (variable === '40' && code === 1040) overrides.scale = value;
  }
  return overrides;
}

function sameCorner(a: Position, b: Position): boolean {
  return a[0] === b[0] && a[1] === b[1];
}

/** Transform from the object coordinate system of an entity (extrusion 210/220/230, elevation 38 or Z) to world. */
function objectTransform(record: DxfRecord): Affine {
  // nearly all entities have no extrusion at all: skip three more lookups for them
  if (!record.has(230) && !record.has(210) && !record.has(220)) return IDENTITY;
  const extrusion = [record.number(210), record.number(220), record.number(230, 1)];
  return ocsTransform(extrusion, record.number(38, record.number(30)));
}

function expandExtent(extent: Extent, position: Position): void {
  if (position[0] < extent[0]) extent[0] = position[0];
  if (position[1] < extent[1]) extent[1] = position[1];
  if (position[0] > extent[2]) extent[2] = position[0];
  if (position[1] > extent[3]) extent[3] = position[1];
}

function shapeExtent(shapes: DxfShape[]): Extent | null {
  const extent: Extent = [Infinity, Infinity, -Infinity, -Infinity];
  for (const shape of shapes) {
    if (shape.type === 'polyline') for (const position of shape.points) expandExtent(extent, position);
    else if (shape.type === 'lines') {
      for (const line of shape.lines) for (const position of line) expandExtent(extent, position);
    } else if (shape.type === 'polygon') {
      for (const polygon of shape.polygons) for (const position of polygon[0]) expandExtent(extent, position);
    } else expandExtent(extent, shape.position);
  }
  return Number.isFinite(extent[0]) && Number.isFinite(extent[1]) ? extent : null;
}

function swapped(position: Position): Position {
  return [position[1], position[0]];
}

/**
 * Swaps the axes of all shapes. The swap mirrors the drawing about the diagonal, which turns an angle
 * measured from the X axis into the same angle measured from the Y axis: texts stay readable.
 */
function swapAxes(shapes: DxfShape[]): void {
  for (const shape of shapes) {
    // positions are replaced, not changed in place: neighbouring segments may share a point
    if (shape.type === 'polyline') shape.points = shape.points.map(swapped);
    else if (shape.type === 'lines') shape.lines = shape.lines.map((line) => line.map(swapped));
    else if (shape.type === 'polygon') shape.polygons = shape.polygons.map((polygon) => polygon.map((ring) => ring.map(swapped)));
    else shape.position = swapped(shape.position);
    if (shape.type === 'text') shape.rotation = normalizeDegrees(90 - shape.rotation);
  }
}

/**
 * Reads a DXF drawing (text format) and reduces it to simple shapes — points, polylines, groups of lines,
 * filled polygons and texts — in the coordinates of the file. Block inserts are expanded, curves are
 * approximated with short segments, and colours, line types and line weights "by layer" and "by block" are
 * resolved.
 *
 * Supported entities: POINT, LINE, LWPOLYLINE and POLYLINE (with arcs and widths), CIRCLE, ARC, ELLIPSE,
 * SPLINE, 3DFACE (as edges), TEXT, MTEXT, INSERT (with visible attributes), HATCH (solid, and patterns line
 * by line), SOLID, TRACE, DIMENSION (from its block, or its text alone), LEADER and MULTILEADER (with
 * arrowheads). Other entities are skipped and listed in `warnings`.
 *
 * @throws {DxfError} when the input is not a readable text DXF file.
 */
export function parseDxf(input: DxfInput, options: ParseOptions = {}): DxfDrawing {
  const { locale } = options;
  const foreground: Rgb = options.foregroundColor ?? [0, 0, 0];
  const circleSegments = Math.max(8, Math.round(options.circleSegments ?? DEFAULT_CIRCLE_SEGMENTS));

  const decoded = decodeDxf(input, options.encoding, locale);
  const sections = readSections(readGroups(decoded.text, locale));
  if (!sections.entities) throw new DxfError('error.noEntitiesSection', {}, locale);

  const warnings: DxfMessage[] = [...decoded.warnings];
  const counters = new Map<string, { key: MessageKey; name: string; count: number }>();
  const count = (key: MessageKey, name = '') => {
    const id = `${key}|${name}`;
    const counter = counters.get(id);
    if (counter) counter.count++;
    else counters.set(id, { key, name, count: 1 });
  };

  // --- tables ---------------------------------------------------------------------------------------------
  const layerRecords = new Map<string, LayerRecord>();
  const lineTypes = new Map<string, number[]>();
  /** Names of blocks by the handles of their records: arrowheads are referenced by handle. */
  const blockNames = new Map<string, string>();
  const dimensionStyles = new Map<string, LeaderArrowStyle>();
  for (const record of sections.tables) {
    const name = record.text(2);
    if (name === undefined) continue;
    if (record.type === 'LAYER') {
      const index = record.number(62, ACI_FOREGROUND);
      const rgb = record.text(420);
      layerRecords.set(name.toUpperCase(), {
        name,
        // a negative colour index marks a layer that is turned off; the colour itself is its absolute value
        color: rgb !== undefined ? trueColor(Number.parseInt(rgb, 10)) : aciColor(Math.abs(index), foreground),
        lineType: (record.text(6) ?? CONTINUOUS).toUpperCase(),
        lineWeight: record.number(370, LINE_WEIGHT_DEFAULT),
        visible: index >= 0 && (record.number(70) & 1) === 0 && name.toUpperCase() !== DEFINITION_POINTS_LAYER,
      });
    } else if (record.type === 'LTYPE') {
      const pattern = dashPattern(record.numbers(49));
      if (pattern) lineTypes.set(name.toUpperCase(), pattern);
    } else if (record.type === 'BLOCK_RECORD') {
      const handle = record.text(5);
      if (handle) blockNames.set(handle.toUpperCase(), name);
    } else if (record.type === 'DIMSTYLE') {
      const style: LeaderArrowStyle = {};
      const arrowHandle = record.text(341);
      if (arrowHandle !== undefined) style.arrowHandle = arrowHandle;
      if (record.has(41)) style.arrowSize = record.number(41);
      if (record.has(40)) style.scale = record.number(40);
      dimensionStyles.set(name.toUpperCase(), style);
    }
  }

  /** Styles of multileaders (MLEADERSTYLE objects) by handle: block of the arrowhead (341) and its size (44) times the scale of the style (142). */
  const multiLeaderStyles = new Map<string, LeaderArrowStyle>();
  for (const record of sections.objects) {
    const handle = record.text(5);
    if (record.type !== 'MLEADERSTYLE' || !handle) continue;
    const style: LeaderArrowStyle = { arrowSize: record.number(44) * (record.number(142, 1) || 1) };
    const arrowHandle = record.text(341);
    if (arrowHandle !== undefined) style.arrowHandle = arrowHandle;
    multiLeaderStyles.set(handle.toUpperCase(), style);
  }

  /** A header variable that has to be positive (or zero, when allowed); otherwise the default of CAD programs. */
  const headerNumber = (name: string, fallback: number, allowZero = false): number => {
    const value = Number.parseFloat(sections.header.get(name) ?? '');
    return Number.isFinite(value) && (value > 0 || (allowZero && value === 0)) ? value : fallback;
  };
  const dimensionScale = headerNumber('$DIMSCALE', 1);
  const dimensionFormat: DimensionFormat = {
    textHeight: headerNumber('$DIMTXT', 2.5) * dimensionScale,
    decimals: Math.min(Math.round(headerNumber('$DIMDEC', 2, true)), 20),
    separator: String.fromCharCode(headerNumber('$DIMDSEP', '.'.charCodeAt(0))),
  };
  const headerArrowSize = headerNumber('$DIMASZ', 2.5);
  const headerLeaderBlock = (sections.header.get('$DIMLDRBLK') ?? '').trim();
  const blockNameOf = (handle: string | undefined): string => (handle && blockNames.get(handle.toUpperCase())) || '';

  const layerOf = (name: string): LayerRecord => {
    const key = name.toUpperCase();
    let layer = layerRecords.get(key);
    if (!layer) {
      // referenced by an object but missing in the LAYER table
      layer = {
        name,
        color: [...foreground],
        lineType: CONTINUOUS,
        lineWeight: LINE_WEIGHT_DEFAULT,
        visible: key !== DEFINITION_POINTS_LAYER,
      };
      layerRecords.set(key, layer);
    }
    return layer;
  };

  // --- blocks ---------------------------------------------------------------------------------------------
  const blocks = new Map<string, Block>();
  let currentBlock: Block | undefined;
  for (const record of sections.blocks) {
    if (record.type === 'BLOCK') {
      const name = record.text(2) ?? '';
      currentBlock = { name, base: point(record, 10, 20), entities: [] };
      blocks.set(name.toUpperCase(), currentBlock);
    } else if (record.type === 'ENDBLK') {
      currentBlock = undefined;
    } else {
      currentBlock?.entities.push(record);
    }
  }

  // --- entities -------------------------------------------------------------------------------------------
  const globalLineTypeScale = Number.parseFloat(sections.header.get('$LTSCALE') ?? '') || 1;
  const shapes: DxfShape[] = [];
  const shapeCounts = new Map<string, number>();

  /**
   * Appearance of an entity: layer (8), colour (420 or 62), line type (6) and line weight (370) — its own,
   * "by layer" or "by block". Inside a block "by block" takes the appearance of the insert and content on
   * layer `0` takes the layer of the insert, as in CAD programs.
   */
  const appearanceOf = (record: DxfRecord, insert: Appearance | undefined): Appearance => {
    const ownLayer = record.text(8) ?? '0';
    const layer = layerOf(insert && ownLayer === '0' ? insert.layer : ownLayer);

    let color: Rgb;
    const rgb = record.text(420);
    const index = Math.abs(record.number(62, ACI_BY_LAYER));
    if (rgb !== undefined) color = trueColor(Number.parseInt(rgb, 10));
    else if (index === ACI_BY_LAYER) color = layer.color;
    else if (index === ACI_BY_BLOCK) color = insert?.color ?? foreground;
    else color = aciColor(index, foreground);

    let lineType = (record.text(6) ?? BY_LAYER).toUpperCase();
    if (lineType === BY_LAYER) lineType = layer.lineType;
    else if (lineType === BY_BLOCK) lineType = insert?.lineType ?? CONTINUOUS;

    let lineWeight = record.number(370, LINE_WEIGHT_BY_LAYER);
    if (lineWeight === LINE_WEIGHT_BY_LAYER) lineWeight = layer.lineWeight;
    else if (lineWeight === LINE_WEIGHT_BY_BLOCK) lineWeight = insert?.lineWeight ?? LINE_WEIGHT_DEFAULT;

    return { layer: layer.name, color, lineType, lineWeight };
  };

  const baseOf = (record: DxfRecord, look: Appearance, scope: Scope, m: Affine): DxfShapeBase => {
    const base: DxfShapeBase = { layer: look.layer, color: look.color, entity: record.type };
    const handle = scope.handle ?? record.text(5);
    if (handle) base.handle = handle;
    if (scope.block) base.block = scope.block;
    const pattern = lineTypes.get(look.lineType);
    if (pattern) {
      const scale = record.number(48, 1) * globalLineTypeScale * meanScale(m);
      base.lineDash = pattern.map((length) => length * scale);
    }
    if (look.lineWeight >= 0) base.lineWeight = look.lineWeight / 100;
    shapeCounts.set(look.layer, (shapeCounts.get(look.layer) ?? 0) + 1);
    return base;
  };

  const addPolyline = (
    record: DxfRecord,
    look: Appearance,
    scope: Scope,
    m: Affine,
    points: Position[],
    closed: boolean,
    width = 0,
  ) => {
    if (points.length < 2) return;
    const shape: DxfShape = { ...baseOf(record, look, scope, m), type: 'polyline', points: applyAll(m, points), closed };
    if (width > 0) shape.width = width * meanScale(m);
    shapes.push(shape);
  };

  const addPolygons = (
    record: DxfRecord,
    look: Appearance,
    scope: Scope,
    m: Affine,
    rings: Position[][],
    fill: 'solid' | 'pattern',
    pattern?: string,
  ) => {
    const polygons = ringsToPolygons(rings.map((ring) => applyAll(m, ring)));
    if (!polygons.length) return;
    const shape: DxfShape = { ...baseOf(record, look, scope, m), type: 'polygon', polygons, fill };
    if (pattern) shape.pattern = pattern;
    shapes.push(shape);
  };

  /** A solid fill whose rings are separate outlines (not boundaries with holes to be sorted out). */
  const addFilled = (record: DxfRecord, look: Appearance, scope: Scope, m: Affine, outlines: Position[][]) => {
    if (!outlines.length) return;
    const polygons = outlines.map((outline) => [applyAll(m, outline)]);
    shapes.push({ ...baseOf(record, look, scope, m), type: 'polygon', polygons, fill: 'solid' });
  };

  const addLines = (
    record: DxfRecord,
    look: Appearance,
    scope: Scope,
    m: Affine,
    lines: Position[][],
    extra: { hatch?: boolean; pattern?: string; width?: number } = {},
  ) => {
    if (!lines.length) return;
    const shape: DxfShape = { ...baseOf(record, look, scope, m), type: 'lines', lines: lines.map((line) => applyAll(m, line)) };
    if (extra.hatch) {
      shape.hatch = true;
      if (extra.pattern) shape.pattern = extra.pattern;
      // the dashes of the pattern are already cut; the line type of the hatch does not apply to them
      delete shape.lineDash;
    }
    if (extra.width) shape.width = extra.width * meanScale(m);
    shapes.push(shape);
  };

  /**
   * A polyline with one width along its whole length is a line of that width (and keeps its line type); one
   * of variable width, such as an arrow that narrows to zero, is a filled outline.
   */
  const addWidePolyline = (
    record: DxfRecord,
    look: Appearance,
    scope: Scope,
    m: Affine,
    vertices: WideVertex[],
    closed: boolean,
  ) => {
    if (vertices.length < 2) return;
    // the widths of the last vertex of an open polyline describe no segment
    const used = closed ? vertices : vertices.slice(0, -1);
    const width = used[0].startWidth;
    if (used.every((vertex) => vertex.startWidth === width && vertex.endWidth === width)) {
      addPolyline(record, look, scope, m, bulgedPolyline(vertices, closed, circleSegments), closed, width);
      return;
    }
    const outline = widePolylineOutline(vertices, closed, circleSegments);
    if (outline) addFilled(record, look, scope, m, [outline]);
  };

  const addLabel = (record: DxfRecord, look: Appearance, scope: Scope, m: Affine, label: Label | undefined) => {
    if (!label) return;
    shapes.push({ ...baseOf(record, look, scope, m), type: 'text', ...transformLabel(label, m) });
  };

  /** Scope of the content of a block that an entity (an insert, a dimension, an arrowhead) brings in. */
  const blockScope = (record: DxfRecord, look: Appearance, scope: Scope, name: string, transform: Affine): Scope => ({
    transform,
    insert: look,
    depth: scope.depth + 1,
    block: scope.block ?? name,
    handle: scope.handle ?? record.text(5),
  });

  /**
   * Arrowhead of a LEADER: from the dimension style of the entity (3) with the overrides in its extended data;
   * without the style in the file, from the header variables. A dimension scale of 0 (fit to the layout) is
   * treated as 1.
   */
  const leaderArrow = (record: DxfRecord): { size: number; block: string } => {
    const style = dimensionStyles.get((record.text(3) ?? 'STANDARD').toUpperCase());
    const overrides = leaderArrowOverrides(record);
    const size = overrides.arrowSize ?? style?.arrowSize ?? headerArrowSize;
    const scale = overrides.scale ?? style?.scale ?? dimensionScale;
    const block =
      overrides.arrowHandle !== undefined || style ? blockNameOf(overrides.arrowHandle ?? style?.arrowHandle) : headerLeaderBlock;
    return { size: size * (scale || 1), block };
  };

  /**
   * Arrowhead of a MULTILEADER: the block of the object (342) when the object has one or overrides the
   * arrowhead of the style (an empty handle is then the default arrow), otherwise the arrowhead of the style
   * (340); the size comes from the style when the object gives none.
   */
  const multiLeaderArrow = (shape: LeaderShape): { size: number; block: string } => {
    const style = shape.styleHandle ? multiLeaderStyles.get(shape.styleHandle.toUpperCase()) : undefined;
    const own = blockNameOf(shape.arrowHandle);
    const block = own || shape.arrowOverridden || !style ? own : blockNameOf(style.arrowHandle);
    const size = shape.arrowSize > 0 ? shape.arrowSize : (style?.arrowSize ?? 0);
    return { size, block };
  };

  /**
   * Arrowheads in the shape of the block with the given name (AutoCAD adds its built-in arrowheads to the
   * file as blocks, e.g. `_Oblique`, and a custom block can be used too) or, without the block, in the
   * built-in shape. An arrowhead block is of unit size, with the tip at its base point and the shaft along
   * the negative X axis.
   */
  const addArrows = (record: DxfRecord, look: Appearance, scope: Scope, shape: LeaderShape, size: number, name: string) => {
    for (const arrow of shape.arrows) {
      const placed = arrowTransform(arrow.tip, arrow.from, size);
      if (!placed) continue;
      const at = compose(scope.transform, placed);
      const block = name ? blocks.get(name.toUpperCase()) : undefined;
      if (block) {
        if (scope.depth >= MAX_BLOCK_DEPTH) count('warning.blockNestingTooDeep');
        else convert(block.entities, blockScope(record, look, scope, name, compose(at, [1, 0, 0, 1, -block.base[0], -block.base[1]])));
        continue;
      }
      const { filled, lines, width } = builtInArrow(name);
      addFilled(record, look, scope, at, filled);
      addLines(record, look, scope, at, lines, { width });
    }
  };

  const addLeader = (record: DxfRecord, look: Appearance, scope: Scope, shape: LeaderShape, arrow: { size: number; block: string }) => {
    addLines(record, look, scope, scope.transform, shape.lines);
    addArrows(record, look, scope, shape, arrow.size, arrow.block);
    if (!shape.text) return;
    const text = decodeSpecialCharacters(plainMText(shape.text.content));
    if (!text.trim()) return;
    const { position, height, rotation, align } = shape.text;
    addLabel(record, look, scope, scope.transform, { position, text, height, rotation, align, baseline: 'top' });
  };

  /** Transform of one instance of an insert: base point → insertion point, with scale, array offset and rotation. */
  const insertTransform = (record: DxfRecord, base: Position, column: number, row: number): Affine => {
    const angle = toRadians(record.number(50));
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const scaleX = record.number(41, 1);
    const scaleY = record.number(42, 1);
    const offsetX = column * record.number(44) - base[0] * scaleX;
    const offsetY = row * record.number(45) - base[1] * scaleY;
    return [
      cos * scaleX,
      sin * scaleX,
      -sin * scaleY,
      cos * scaleY,
      cos * offsetX - sin * offsetY + record.number(10),
      sin * offsetX + cos * offsetY + record.number(20),
    ];
  };

  const convert = (records: DxfRecord[], scope: Scope): void => {
    for (let i = 0; i < records.length; i++) {
      const record = records[i];
      const type = record.type;
      // paper space content (layouts) is not part of the drawing itself
      if (scope.depth === 0 && record.number(67) === 1) continue;
      if (SILENTLY_IGNORED.has(type)) continue;

      const look = appearanceOf(record, scope.insert);
      const ocs = OCS_ENTITIES.has(type) ? objectTransform(record) : IDENTITY;
      const transform = ocs === IDENTITY ? scope.transform : compose(scope.transform, ocs);

      switch (type) {
        case 'POINT': {
          const shape: DxfShape = { ...baseOf(record, look, scope, transform), type: 'point', position: apply(transform, point(record, 10, 20)) };
          const label = pointLabel(record);
          if (label) shape.label = label;
          shapes.push(shape);
          break;
        }
        case 'LINE':
          addPolyline(record, look, scope, transform, [point(record, 10, 20), point(record, 11, 21)], false);
          break;
        case 'CIRCLE': {
          const points = arcPoints(point(record, 10, 20), record.number(40), 0, 2 * Math.PI, circleSegments);
          points.pop();
          addPolyline(record, look, scope, transform, points, true);
          break;
        }
        case 'ARC': {
          const start = record.number(50);
          const sweep = sweepBetween(start, record.number(51, 360));
          addPolyline(record, look, scope, transform, arcPoints(point(record, 10, 20), record.number(40), toRadians(start), sweep, circleSegments), false);
          break;
        }
        case 'ELLIPSE': {
          // parameters of the start and the end are in radians; 0 and 2π make the full ellipse
          const start = record.number(41);
          const sweep = sweepBetweenRadians(start, record.number(42, 2 * Math.PI));
          const full = 2 * Math.PI - sweep < 1e-6;
          // the coordinates are in the world system, but with the extrusion direction -Z the minor axis lies
          // on the other side of the major one
          const ratio = record.number(40, 1) * (record.number(230, 1) < 0 ? -1 : 1);
          const points = ellipsePoints(point(record, 10, 20), point(record, 11, 21), ratio, start, sweep, circleSegments);
          if (full) points.pop();
          addPolyline(record, look, scope, transform, points, full);
          break;
        }
        case 'SPLINE': {
          // degree (71), knots (40), control points (10/20) and weights (41, for a rational spline)
          const controlYs = record.numbers(20);
          const controls: Position[] = record.numbers(10).map((x, k) => [x, controlYs[k] ?? 0]);
          const degree = record.number(71, 3);
          let points: Position[];
          if (controls.length > degree) points = splinePoints(degree, record.numbers(40), controls, record.numbers(41));
          else {
            // stored as fit points only: the exact curve depends on tangents the file usually does not give
            const fitYs = record.numbers(21);
            points = record.numbers(11).map((x, k) => [x, fitYs[k] ?? 0]);
          }
          addPolyline(record, look, scope, transform, points, false);
          break;
        }
        case '3DFACE': {
          // drawn as edges, the way 2D drawings show a face: 1–2, 2–3, 3–4 and 4–1, without the ones marked
          // as invisible (70, bits 1, 2, 4, 8) and the empty ones (a triangle has corners 3 and 4 equal)
          const corners = [point(record, 10, 20), point(record, 11, 21), point(record, 12, 22), point(record, 13, 23)];
          const hidden = record.number(70);
          const edges: Position[][] = [];
          corners.forEach((from, k) => {
            const to = corners[(k + 1) % corners.length];
            if ((hidden & (1 << k)) === 0 && !sameCorner(from, to)) edges.push([from, to]);
          });
          addLines(record, look, scope, transform, edges);
          break;
        }
        case 'LWPOLYLINE':
          addWidePolyline(record, look, scope, transform, lightweightVertices(record), (record.number(70) & 1) !== 0);
          break;
        case 'POLYLINE': {
          // vertices follow as separate records, up to SEQEND
          const flags = record.number(70);
          const startWidth = record.number(40);
          const endWidth = record.number(41, startWidth);
          const vertices: WideVertex[] = [];
          while (i + 1 < records.length && records[i + 1].type === 'VERTEX') {
            const vertex = records[++i];
            // control points of a spline-fit curve and vertices of meshes are not on the curve
            if ((vertex.number(70) & (16 | 64 | 128)) !== 0) continue;
            vertices.push({
              point: point(vertex, 10, 20),
              bulge: vertex.number(42),
              startWidth: vertex.number(40, startWidth),
              endWidth: vertex.number(41, endWidth),
            });
          }
          if ((flags & (16 | 64)) !== 0) {
            // polygon and polyface meshes are 3D surfaces
            count('warning.unsupportedEntity', 'POLYLINE (mesh)');
            break;
          }
          addWidePolyline(record, look, scope, transform, vertices, (flags & 1) !== 0);
          break;
        }
        case 'TEXT':
          addLabel(record, look, scope, transform, textLabel(record, 73));
          break;
        case 'MTEXT':
          addLabel(record, look, scope, transform, mtextLabel(record));
          break;
        case 'SOLID':
        case 'TRACE': {
          // corners 3 and 4 are stored swapped, so the outline is 1-2-4-3; equal corners 3 and 4 make a triangle
          const [p1, p2, p3, p4] = [point(record, 10, 20), point(record, 11, 21), point(record, 12, 22), point(record, 13, 23)];
          const isTriangle = !record.has(13) || (p3[0] === p4[0] && p3[1] === p4[1]);
          const outline = isTriangle ? [p1, p2, p3] : [p1, p2, p4, p3];
          addPolygons(record, look, scope, transform, [[...outline, [p1[0], p1[1]]]], 'solid');
          break;
        }
        case 'HATCH': {
          const rings = readHatchBoundaries(record, circleSegments);
          // gradient fills are solid fills too
          const solid = record.number(70) === 1 || record.number(450) === 1;
          if (solid) {
            addPolygons(record, look, scope, transform, rings, 'solid');
            break;
          }
          // a pattern is drawn line by line, clipped to the boundaries...
          const pattern = readHatchPattern(record);
          const segments = pattern.length ? hatchPatternSegments(rings, pattern) : undefined;
          if (segments) {
            addLines(record, look, scope, transform, segments, { hatch: true, pattern: record.text(2) });
            break;
          }
          // ...unless it is too dense for that or the file does not define it: then the area is tinted
          if (rings.length) count('warning.hatchPatternSimplified');
          addPolygons(record, look, scope, transform, rings, 'pattern', record.text(2));
          break;
        }
        case 'DIMENSION': {
          // a dimension is drawn by its anonymous block: lines, arrowheads and the text
          const name = record.text(2) ?? '';
          const block = name ? blocks.get(name.toUpperCase()) : undefined;
          if (block && scope.depth < MAX_BLOCK_DEPTH) {
            const shift: Affine = [1, 0, 0, 1, record.number(12) - block.base[0], record.number(22) - block.base[1]];
            convert(block.entities, blockScope(record, look, scope, name, compose(scope.transform, shift)));
          } else {
            addLabel(record, look, scope, scope.transform, dimensionLabel(record, dimensionFormat));
          }
          break;
        }
        case 'LEADER': {
          const arrow = leaderArrow(record);
          addLeader(record, look, scope, readLeader(record, arrow.size), arrow);
          break;
        }
        case 'MULTILEADER':
        case 'MLEADER': {
          const shape = readMultiLeader(record);
          addLeader(record, look, scope, shape, multiLeaderArrow(shape));
          break;
        }
        case 'INSERT': {
          const name = record.text(2) ?? '';
          const block = blocks.get(name.toUpperCase());
          const inner = blockScope(record, look, scope, name, transform);
          if (!block) count('warning.blockNotFound', name);
          else if (scope.depth >= MAX_BLOCK_DEPTH) count('warning.blockNestingTooDeep');
          else {
            const columns = Math.max(1, Math.round(record.number(70, 1)));
            const rows = Math.max(1, Math.round(record.number(71, 1)));
            for (let column = 0; column < columns; column++) {
              for (let row = 0; row < rows; row++) {
                convert(block.entities, { ...inner, transform: compose(transform, insertTransform(record, block.base, column, row)) });
              }
            }
          }
          if ((record.number(66) & 1) === 0) break;
          // attribute values follow the insert as separate records, up to SEQEND
          while (i + 1 < records.length && records[i + 1].type === 'ATTRIB') {
            const attribute = records[++i];
            if ((attribute.number(70) & 1) !== 0) continue; // invisible attribute
            const attributeScope: Scope = { ...scope, block: inner.block, handle: inner.handle };
            const attributeTransform = compose(scope.transform, objectTransform(attribute));
            addLabel(attribute, appearanceOf(attribute, scope.insert), attributeScope, attributeTransform, textLabel(attribute, 74));
          }
          break;
        }
        default:
          count('warning.unsupportedEntity', type);
      }
    }
  };

  convert(sections.entities, { transform: IDENTITY, depth: 0 });
  if (options.swapXY) swapAxes(shapes);

  for (const { key, name, count: total } of counters.values()) {
    if (key === 'warning.unsupportedEntity') warnings.push(createMessage(key, { type: name, count: total }, locale));
    else if (key === 'warning.blockNotFound') warnings.push(createMessage(key, { name, count: total }, locale));
    else if (key === 'warning.blockNestingTooDeep') warnings.push(createMessage(key, { depth: MAX_BLOCK_DEPTH, count: total }, locale));
    else warnings.push(createMessage(key, { count: total }, locale));
  }
  if (!shapes.length) warnings.push(createMessage('warning.noDrawableEntities', {}, locale));

  const layers: DxfLayer[] = [...layerRecords.values()].map((record) => {
    const layer: DxfLayer = {
      name: record.name,
      color: record.color,
      lineType: record.lineType,
      visible: record.visible,
      shapeCount: shapeCounts.get(record.name) ?? 0,
    };
    if (record.lineWeight >= 0) layer.lineWeight = record.lineWeight / 100;
    return layer;
  });

  const drawing: DxfDrawing = { layers, shapes, extent: shapeExtent(shapes), warnings };
  const version = sections.header.get('$ACADVER');
  const codePage = sections.header.get('$DWGCODEPAGE');
  if (version) drawing.version = version;
  if (codePage) drawing.codePage = codePage;
  return drawing;
}
