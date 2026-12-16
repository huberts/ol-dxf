/**
 * The OpenLayers-independent core of ol-dxf: reads a DXF file into simple shapes. Use it directly with
 * another map library, or through `dxf2ol()` from the main entry point.
 */
export { parseDxf } from './parse.js';
export { DxfError } from './errors.js';
export { aciColor, trueColor } from './colors.js';
export {
  DEFAULT_LOCALE,
  getLocale,
  getLocales,
  registerLocale,
  setLocale,
  translate,
} from './i18n/index.js';
export type { DxfMessage, MessageCatalogue, MessageKey, MessageParams } from './i18n/index.js';
export type {
  DxfDrawing,
  DxfInput,
  DxfLayer,
  DxfPoint,
  DxfPolygon,
  DxfPolyline,
  DxfShape,
  DxfShapeBase,
  DxfText,
  Extent,
  ParseOptions,
  Position,
  Rgb,
  TextAlign,
  TextBaseline,
} from './types.js';
