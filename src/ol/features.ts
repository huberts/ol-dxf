import Feature from 'ol/Feature.js';
import type Geometry from 'ol/geom/Geometry.js';
import LineString from 'ol/geom/LineString.js';
import MultiLineString from 'ol/geom/MultiLineString.js';
import MultiPolygon from 'ol/geom/MultiPolygon.js';
import Point from 'ol/geom/Point.js';
import Polygon from 'ol/geom/Polygon.js';
import { get as getProjection, getTransform } from 'ol/proj.js';
import type { ProjectionLike } from 'ol/proj.js';

import { DxfError } from '../core/errors.js';
import { parseDxf } from '../core/parse.js';
import type { DxfDrawing, DxfInput, DxfShape, ParseOptions, Position } from '../core/types.js';

export interface FeatureOptions {
  /**
   * Coordinate reference system of the drawing, e.g. `EPSG:2177`. A DXF file does not store it, so it has to
   * come from the application. It must be known to OpenLayers (`ol/proj/proj4` `register()` for most systems).
   */
  dataProjection?: ProjectionLike;
  /** Coordinate reference system of the map view. Features are transformed to it when both systems are given. */
  featureProjection?: ProjectionLike;
  /** Language of error messages; defaults to the one set with `setLocale()` (initially Polish). */
  locale?: string;
  /**
   * Keep the objects of layers that are turned off or frozen in the drawing, and of the non-plotting
   * `Defpoints` layer. By default they are left out, so that the features are what the drawing shows.
   * `createDxfStyle()` can hide them instead (`hiddenLayers`), which is what `dxfToOl()` does.
   */
  includeHiddenLayers?: boolean;
}

/** A coordinate transform of OpenLayers: works on a flat array of coordinates. */
type Transform = (input: number[], output?: number[], dimension?: number) => number[];

function projectionCode(projection: ProjectionLike): string {
  return typeof projection === 'string' ? projection : (projection?.getCode() ?? '');
}

/** Transform from the system of the drawing to the system of the map; undefined when none is needed. */
function createTransform(options: FeatureOptions): Transform | undefined {
  const { dataProjection, featureProjection } = options;
  if (!dataProjection || !featureProjection) return undefined;
  const source = getProjection(dataProjection);
  if (!source) throw new DxfError('error.unknownProjection', { code: projectionCode(dataProjection) }, options.locale);
  const destination = getProjection(featureProjection);
  if (!destination) {
    throw new DxfError('error.unknownProjection', { code: projectionCode(featureProjection) }, options.locale);
  }
  if (source === destination || source.getCode() === destination.getCode()) return undefined;
  const transform = getTransform(source, destination);
  // OpenLayers has no way from one system to the other
  if (!transform) throw new DxfError('error.unknownProjection', { code: source.getCode() }, options.locale);
  return transform;
}

/**
 * How a projection changes lengths and directions around a point: the scale and the direction (in radians)
 * of a short step taken from the point at the given angle.
 */
function localFrame(transform: Transform, position: Position, angle: number): { scale: number; angle: number } {
  const step = Math.max(Math.abs(position[0]), Math.abs(position[1]), 1) * 1e-7;
  const from = transform([position[0], position[1]], undefined, 2);
  const to = transform([position[0] + step * Math.cos(angle), position[1] + step * Math.sin(angle)], undefined, 2);
  const dx = to[0] - from[0];
  const dy = to[1] - from[1];
  return { scale: Math.hypot(dx, dy) / step, angle: Math.atan2(dy, dx) };
}

function shapeToFeature(shape: DxfShape, transform: Transform | undefined): Feature<Geometry> {
  const properties: Record<string, unknown> = { layer: shape.layer, color: shape.color, entity: shape.entity };
  if (shape.handle) properties.handle = shape.handle;
  if (shape.block) properties.block = shape.block;
  if (shape.lineWeight !== undefined) properties.lineWidth = shape.lineWeight;

  let geometry: Geometry;
  let origin: Position;
  if (shape.type === 'point') {
    origin = shape.position;
    geometry = new Point(shape.position);
    if (shape.label) properties.pointLabel = shape.label;
  } else if (shape.type === 'text') {
    origin = shape.position;
    geometry = new Point(shape.position);
    properties.text = shape.text;
    properties.textAlign = shape.align;
    properties.textBaseline = shape.baseline;
    let height = shape.height;
    let rotation = shape.rotation;
    if (transform) {
      const frame = localFrame(transform, origin, (rotation * Math.PI) / 180);
      height *= frame.scale;
      rotation = (frame.angle * 180) / Math.PI;
    }
    properties.textHeight = height;
    properties.textRotation = rotation;
  } else if (shape.type === 'polyline') {
    origin = shape.points[0];
    geometry = new LineString(shape.closed ? [...shape.points, shape.points[0]] : shape.points);
    if (shape.width !== undefined) properties.strokeWidth = shape.width;
  } else if (shape.type === 'lines') {
    origin = shape.lines[0][0];
    geometry = new MultiLineString(shape.lines);
    if (shape.hatch) {
      properties.hatch = 'lines';
      if (shape.pattern) properties.hatchPattern = shape.pattern;
    }
    if (shape.width !== undefined) properties.strokeWidth = shape.width;
  } else {
    origin = shape.polygons[0][0][0];
    geometry = shape.polygons.length === 1 ? new Polygon(shape.polygons[0]) : new MultiPolygon(shape.polygons);
    properties.hatch = shape.fill;
    if (shape.pattern) properties.hatchPattern = shape.pattern;
  }
  if (shape.lineDash) properties.lineDash = shape.lineDash;

  if (transform) {
    // dash lengths and widths are lengths on the ground, so they change with the scale of the projection
    if (properties.lineDash || properties.strokeWidth !== undefined) {
      const { scale } = localFrame(transform, origin, 0);
      if (shape.lineDash) properties.lineDash = shape.lineDash.map((length) => length * scale);
      if ((shape.type === 'polyline' || shape.type === 'lines') && shape.width !== undefined) {
        properties.strokeWidth = shape.width * scale;
      }
    }
    geometry.applyTransform(transform);
  }

  const feature = new Feature<Geometry>(geometry);
  // nobody listens to a feature that is being created, so skip a change event per property
  feature.setProperties(properties, true);
  return feature;
}

/**
 * OpenLayers features for the shapes of a drawing, in drawing order. The appearance of each shape is stored
 * in feature properties, which `createDxfStyle()` turns into styles:
 *
 * - `layer`, `color` (`[r, g, b]`), `entity` (DXF type), `handle`, `block` (name, for content of a block),
 * - points: `pointLabel` (a text attached to the point, e.g. its number),
 * - lines: `lineDash` (map units), `lineWidth` (line weight in mm), `strokeWidth` (polyline width, map units),
 * - fills: `hatch` (`solid`, `pattern` for a tinted area, `lines` for the lines of a pattern), `hatchPattern`
 *   (pattern name),
 * - texts (point geometry): `text`, `textHeight` (map units), `textRotation` (degrees counter-clockwise),
 *   `textAlign`, `textBaseline`.
 *
 * Objects of layers that the drawing does not show (turned off, frozen, `Defpoints`) are left out unless
 * `includeHiddenLayers` is set.
 */
export function drawingToFeatures(drawing: DxfDrawing, options: FeatureOptions = {}): Feature<Geometry>[] {
  const transform = createTransform(options);
  let shapes = drawing.shapes;
  if (!options.includeHiddenLayers) {
    const hidden = new Set(drawing.layers.filter((layer) => !layer.visible).map((layer) => layer.name));
    if (hidden.size) shapes = shapes.filter((shape) => !hidden.has(shape.layer));
  }
  return shapes.map((shape) => shapeToFeature(shape, transform));
}

/** Reads a DXF file straight into OpenLayers features; see `drawingToFeatures()` for their properties. */
export function dxfToFeatures(input: DxfInput, options: ParseOptions & FeatureOptions = {}): Feature<Geometry>[] {
  return drawingToFeatures(parseDxf(input, options), options);
}
