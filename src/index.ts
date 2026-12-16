/**
 * ol-dxf: DXF drawings as OpenLayers vector layers.
 *
 * `dxf2ol()` is the main function. Everything from the OpenLayers-independent core (`ol-dxf/core`) is
 * re-exported here, so that one import is enough.
 */
export { dxf2ol, getDxfInfo, setDxfLayerVisible, DXF_INFO_PROPERTY } from './ol/layer.js';
export type { Dxf2olOptions, DxfInfo, DxfVectorLayer } from './ol/layer.js';
export { drawingToFeatures, dxf2features } from './ol/features.js';
export type { FeatureOptions } from './ol/features.js';
export { createDxfStyle } from './ol/style.js';
export type { DxfStyleOptions } from './ol/style.js';
export * from './core/index.js';
