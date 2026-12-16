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
  meanScale,
  ocsTransform,
  ringsToPolygons,
  sweepBetween,
  toDegrees,
  toRadians,
} from './geometry.js';
import type { Affine, BulgeVertex } from './geometry.js';
import { readGroups, readSections } from './groups.js';
import type { DxfRecord } from './groups.js';
import { readHatchBoundaries } from './hatch.js';
import { createMessage } from './i18n/index.js';
import type { DxfMessage, MessageKey } from './i18n/index.js';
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

/** Vertices of an LWPOLYLINE: codes 10/20 repeat for every vertex and an optional bulge (42) follows its vertex. */
function lightweightVertices(record: DxfRecord): BulgeVertex[] {
  const vertices: BulgeVertex[] = [];
  for (let index = record.start; index < record.end; index++) {
    const code = record.codeAt(index);
    if (code !== 10 && code !== 20 && code !== 42) continue;
    const value = Number.parseFloat(record.valueAt(index));
    const last = vertices[vertices.length - 1];
    if (code === 10) vertices.push({ point: [value, 0], bulge: 0 });
    else if (!last) continue;
    else if (code === 20) last.point[1] = value;
    else last.bulge = Number.isFinite(value) ? value : 0;
  }
  return vertices;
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
    else if (shape.type === 'polygon') {
      for (const polygon of shape.polygons) for (const position of polygon[0]) expandExtent(extent, position);
    } else expandExtent(extent, shape.position);
  }
  return Number.isFinite(extent[0]) && Number.isFinite(extent[1]) ? extent : null;
}

function swapPosition(position: Position): void {
  const x = position[0];
  position[0] = position[1];
  position[1] = x;
}

/**
 * Swaps the axes of all shapes. The swap mirrors the drawing about the diagonal, which turns an angle
 * measured from the X axis into the same angle measured from the Y axis: texts stay readable.
 */
function swapAxes(shapes: DxfShape[]): void {
  for (const shape of shapes) {
    if (shape.type === 'polyline') shape.points.forEach(swapPosition);
    else if (shape.type === 'polygon') shape.polygons.forEach((polygon) => polygon.forEach((ring) => ring.forEach(swapPosition)));
    else swapPosition(shape.position);
    if (shape.type === 'text') shape.rotation = normalizeDegrees(90 - shape.rotation);
  }
}

/**
 * Reads a DXF drawing (text format) and reduces it to simple shapes — points, polylines, filled polygons
 * and texts — in the coordinates of the file. Block inserts are expanded, curves are approximated with
 * short segments, and colours, line types and line weights "by layer" and "by block" are resolved.
 *
 * Supported entities: POINT, LINE, LWPOLYLINE and POLYLINE (with arcs), CIRCLE, ARC, TEXT, MTEXT, INSERT
 * (with visible attributes), HATCH, SOLID and TRACE. Other entities are skipped and listed in `warnings`.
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
    }
  }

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

  const addLabel = (record: DxfRecord, look: Appearance, scope: Scope, m: Affine, label: Label | undefined) => {
    if (!label) return;
    shapes.push({ ...baseOf(record, look, scope, m), type: 'text', ...transformLabel(label, m) });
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
        case 'POINT':
          shapes.push({ ...baseOf(record, look, scope, transform), type: 'point', position: apply(transform, point(record, 10, 20)) });
          break;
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
        case 'LWPOLYLINE': {
          const closed = (record.number(70) & 1) !== 0;
          const points = bulgedPolyline(lightweightVertices(record), closed, circleSegments);
          addPolyline(record, look, scope, transform, points, closed, record.number(43));
          break;
        }
        case 'POLYLINE': {
          // vertices follow as separate records, up to SEQEND
          const flags = record.number(70);
          const vertices: BulgeVertex[] = [];
          while (i + 1 < records.length && records[i + 1].type === 'VERTEX') {
            const vertex = records[++i];
            // control points of a spline-fit curve are not on the curve
            if ((vertex.number(70) & 16) === 0) vertices.push({ point: point(vertex, 10, 20), bulge: vertex.number(42) });
          }
          if ((flags & (16 | 64)) !== 0) {
            // polygon and polyface meshes are 3D surfaces
            count('warning.unsupportedEntity', 'POLYLINE (mesh)');
            break;
          }
          const closed = (flags & 1) !== 0;
          const startWidth = record.number(40);
          const width = startWidth === record.number(41, startWidth) ? startWidth : 0;
          addPolyline(record, look, scope, transform, bulgedPolyline(vertices, closed, circleSegments), closed, width);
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
          if (!solid && rings.length) count('warning.hatchPatternSimplified');
          addPolygons(record, look, scope, transform, rings, solid ? 'solid' : 'pattern', solid ? undefined : record.text(2));
          break;
        }
        case 'INSERT': {
          const name = record.text(2) ?? '';
          const block = blocks.get(name.toUpperCase());
          const inner: Scope = {
            transform,
            insert: look,
            depth: scope.depth + 1,
            block: scope.block ?? name,
            handle: scope.handle ?? record.text(5),
          };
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
