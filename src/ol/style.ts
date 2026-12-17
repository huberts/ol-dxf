import type { FeatureLike } from 'ol/Feature.js';
import CircleStyle from 'ol/style/Circle.js';
import Fill from 'ol/style/Fill.js';
import Stroke from 'ol/style/Stroke.js';
import Style from 'ol/style/Style.js';
import type { StyleFunction } from 'ol/style/Style.js';
import Text from 'ol/style/Text.js';

import type { Rgb } from '../core/types.js';

export interface DxfStyleOptions {
  /** CSS font family of texts. Defaults to `Arial, Helvetica, sans-serif`. */
  fontFamily?: string;
  /** Texts whose letters would be lower than this many pixels are not drawn. Defaults to 3. */
  minTextSize?: number;
  /** Lower limit of line widths, in pixels. Defaults to 1. */
  minLineWidth?: number;
  /** Width of lines that have no line weight of their own, in pixels. Defaults to `minLineWidth`. */
  defaultLineWidth?: number;
  /** Radius of POINT entities, in pixels. Defaults to 1.5. */
  pointRadius?: number;
  /** Font size of the labels of points (`pointLabel`), in pixels; 0 hides them. Defaults to 12. */
  pointLabelSize?: number;
  /** Opacity of pattern hatches that are drawn as a translucent fill, not line by line. Defaults to 0.15. */
  patternFillOpacity?: number;
  /**
   * CSS colour of an outline around texts and points, which keeps them readable on any background, e.g.
   * `rgba(255,255,255,0.8)`. By default there is no outline, as in the drawing.
   */
  haloColor?: string;
  /** Names of drawing layers that are not drawn. The set is read on every render, so it may be changed later. */
  hiddenLayers?: ReadonlySet<string>;
}

/** Line weights are plotted sizes; on screen a millimetre is this many CSS pixels. */
const PIXELS_PER_MILLIMETRE = 96 / 25.4;

/** DXF text height is the height of capital letters, which is about this part of the font size. */
const CAP_HEIGHT_RATIO = 0.716;

/** A dash pattern shorter than this many pixels would blur into a grey line, so the line is drawn solid. */
const MIN_DASH_PERIOD = 6;

const MAX_CACHED_STYLES = 4000;

function css(color: Rgb, alpha = 1): string {
  return alpha >= 1 ? `rgb(${color[0]},${color[1]},${color[2]})` : `rgba(${color[0]},${color[1]},${color[2]},${alpha})`;
}

function half(value: number): number {
  return Math.round(value * 2) / 2;
}

/**
 * Dash pattern in pixels for a pattern in map units. Dots (dashes of zero length) get the width of the line,
 * and gaps stay visible.
 */
function dashInPixels(dash: number[], resolution: number, width: number): number[] | undefined {
  let period = 0;
  const pixels = dash.map((length, index) => {
    const value = length / resolution;
    period += value;
    return half(Math.max(value, index % 2 === 0 ? width : 1));
  });
  return period >= MIN_DASH_PERIOD ? pixels : undefined;
}

/** Fills and hatch lines are drawn under the other objects, so that they do not cover outlines and texts. */
const FILL_Z_INDEX = -1;

const TEXT_HALO_WIDTH = 2;
const POINT_LABEL_HALO_WIDTH = 3;
const POINT_HALO_WIDTH = 1.5;
/** Gap between a point and its label, in pixels. */
const POINT_LABEL_GAP = 3;

/**
 * Style function that draws features made by `dxfToFeatures()` the way the drawing looks in a CAD program:
 * colours, line weights and dash patterns, fills and hatch lines, and texts whose size follows the map scale.
 * It works as the style of a layer and as the style of single features (`feature.setStyle()`).
 */
export function createDxfStyle(options: DxfStyleOptions = {}): StyleFunction {
  const fontFamily = options.fontFamily ?? 'Arial, Helvetica, sans-serif';
  const minTextSize = options.minTextSize ?? 3;
  const minLineWidth = options.minLineWidth ?? 1;
  const defaultLineWidth = Math.max(minLineWidth, options.defaultLineWidth ?? minLineWidth);
  const pointRadius = options.pointRadius ?? 1.5;
  const pointLabelSize = options.pointLabelSize ?? 12;
  const patternFillOpacity = options.patternFillOpacity ?? 0.15;
  const haloColor = options.haloColor;
  const hiddenLayers = options.hiddenLayers;
  const halo = (width: number): Stroke | undefined => (haloColor ? new Stroke({ color: haloColor, width }) : undefined);

  // drawings have thousands of objects but only a few distinct looks, so styles are shared
  const shared = new Map<string, Style>();
  const share = (key: string, create: () => Style): Style => {
    let style = shared.get(key);
    if (!style) {
      if (shared.size >= MAX_CACHED_STYLES) shared.clear();
      style = create();
      shared.set(key, style);
    }
    return style;
  };
  const textStyles = new WeakMap<FeatureLike, { size: number; style: Style }>();
  const labelledPointStyles = new WeakMap<FeatureLike, Style[]>();

  return (feature, resolution) => {
    if (hiddenLayers?.has(feature.get('layer') as string)) return undefined;
    const color = (feature.get('color') as Rgb | undefined) ?? [0, 0, 0];

    const text: unknown = feature.get('text');
    if (typeof text === 'string') {
      const letterHeight = (feature.get('textHeight') as number) / resolution;
      if (!(letterHeight >= minTextSize)) return undefined;
      const size = Math.round((letterHeight / CAP_HEIGHT_RATIO) * 10) / 10;
      const cached = textStyles.get(feature);
      if (cached && cached.size === size) return cached.style;
      const style = new Style({
        text: new Text({
          text,
          font: `${size}px ${fontFamily}`,
          fill: new Fill({ color: css(color) }),
          stroke: halo(TEXT_HALO_WIDTH),
          rotation: (-((feature.get('textRotation') as number) || 0) * Math.PI) / 180,
          rotateWithView: true,
          textAlign: feature.get('textAlign') as CanvasTextAlign,
          textBaseline: feature.get('textBaseline') as CanvasTextBaseline,
        }),
      });
      textStyles.set(feature, { size, style });
      return style;
    }

    const hatch: unknown = feature.get('hatch');
    if (hatch === 'solid' || hatch === 'pattern') {
      const alpha = hatch === 'solid' ? 1 : patternFillOpacity;
      return share(
        `fill|${color.join(',')}|${alpha}`,
        () => new Style({ fill: new Fill({ color: css(color, alpha) }), zIndex: FILL_Z_INDEX }),
      );
    }

    const lineWidth: unknown = feature.get('lineWidth');
    if (hatch === 'lines') {
      // the rhythm of the pattern is already in the segments: thin continuous lines
      const width = half(typeof lineWidth === 'number' ? Math.max(1, lineWidth * PIXELS_PER_MILLIMETRE) : 1);
      return share(
        `hatch|${color.join(',')}|${width}`,
        () => new Style({ stroke: new Stroke({ color: css(color), width }), zIndex: FILL_Z_INDEX }),
      );
    }

    if (feature.getGeometry()?.getType() === 'Point') {
      const pointStyle = share(
        `point|${color.join(',')}`,
        () =>
          new Style({
            image: new CircleStyle({ radius: pointRadius, fill: new Fill({ color: css(color) }), stroke: halo(POINT_HALO_WIDTH) }),
          }),
      );
      const label: unknown = feature.get('pointLabel');
      if (typeof label !== 'string' || !(pointLabelSize > 0)) return pointStyle;
      let styles = labelledPointStyles.get(feature);
      if (!styles) {
        // the label is not a text of the drawing: it keeps its size on the screen and stands beside the point
        const labelStyle = new Style({
          text: new Text({
            text: label,
            font: `${pointLabelSize}px ${fontFamily}`,
            textAlign: 'left',
            textBaseline: 'middle',
            offsetX: pointRadius + POINT_LABEL_GAP,
            fill: new Fill({ color: css(color) }),
            stroke: halo(POINT_LABEL_HALO_WIDTH),
          }),
        });
        styles = [pointStyle, labelStyle];
        labelledPointStyles.set(feature, styles);
      }
      return styles;
    }

    let width = typeof lineWidth === 'number' ? Math.max(minLineWidth, lineWidth * PIXELS_PER_MILLIMETRE) : defaultLineWidth;
    // the width of a wide polyline is a size on the ground, so it grows when the map is zoomed in
    const strokeWidth: unknown = feature.get('strokeWidth');
    if (typeof strokeWidth === 'number') width = Math.max(width, strokeWidth / resolution);
    width = half(width);
    const lineDash = feature.get('lineDash') as number[] | undefined;
    const dash = lineDash ? dashInPixels(lineDash, resolution, width) : undefined;
    return share(
      `line|${color.join(',')}|${width}|${dash ? dash.join(',') : ''}`,
      () =>
        new Style({
          stroke: new Stroke({ color: css(color), width, lineDash: dash, lineCap: dash ? 'butt' : 'round' }),
        }),
    );
  };
}
