import type Feature from 'ol/Feature.js';
import type Geometry from 'ol/geom/Geometry.js';
import VectorLayer from 'ol/layer/Vector.js';
import VectorSource from 'ol/source/Vector.js';

import type { DxfMessage } from '../core/index.js';
import { parseDxf } from '../core/parse.js';
import type { DxfDrawing, DxfInput, DxfLayer, Extent, ParseOptions } from '../core/types.js';
import { drawingToFeatures } from './features.js';
import type { FeatureOptions } from './features.js';
import { createDxfStyle } from './style.js';
import type { DxfStyleOptions } from './style.js';

/** The kind of layer `dxfToOl()` returns: a regular OpenLayers vector layer. */
export type DxfVectorLayer = VectorLayer<VectorSource<Feature<Geometry>>>;

export type DxfToOlOptions = ParseOptions & Omit<FeatureOptions, 'includeHiddenLayers'> & Omit<DxfStyleOptions, 'hiddenLayers'>;

/** What the file said besides its objects; available from the layer with `getDxfInfo()`. */
export interface DxfInfo {
  /** DXF version from the header, e.g. `AC1018`. */
  version?: string;
  /** Code page from the header, e.g. `ANSI_1250`. */
  codePage?: string;
  /** Layers of the drawing. `visible` follows `setDxfLayerVisible()`. */
  layers: DxfLayer[];
  /** Extent of the drawing in its own coordinates (before the transformation to the map projection). */
  extent: Extent | null;
  /** Problems that did not stop the conversion, e.g. skipped objects of unsupported types. */
  warnings: DxfMessage[];
}

/** Name of the layer property that holds `DxfInfo`. */
export const DXF_INFO_PROPERTY = 'dxf';

const hiddenLayerSets = new WeakMap<object, Set<string>>();

function isDrawing(input: DxfInput | DxfDrawing): input is DxfDrawing {
  return typeof input === 'object' && input !== null && Array.isArray((input as DxfDrawing).shapes);
}

/**
 * Converts a DXF file into an OpenLayers vector layer that looks like the drawing: add it to a map with
 * `map.addLayer()`. The features are in `layer.getSource()`, their properties are described at
 * `drawingToFeatures()`, and the layers and warnings of the file are available from `getDxfInfo(layer)`.
 *
 * A DXF file does not say which coordinate reference system it uses. Pass it as `dataProjection`, together
 * with the projection of the map view as `featureProjection`, unless the drawing already is in map coordinates.
 *
 * @param input Content of the file: an `ArrayBuffer` or typed array (recommended: texts are then decoded
 * with the code page of the drawing) or a string. A drawing already read with `parseDxf()` is accepted too,
 * e.g., to look at its extent before choosing a projection; parse options are then ignored.
 * @param options
 * @throws {DxfError} when the input is not a readable text DXF file; the message is translated.
 */
export function dxfToOl(input: DxfInput | DxfDrawing, options: DxfToOlOptions = {}): DxfVectorLayer {
  const drawing = isDrawing(input) ? input : parseDxf(input, options);
  // hidden layers stay in the source, so that `setDxfLayerVisible()` can show them
  const features = drawingToFeatures(drawing, { ...options, includeHiddenLayers: true });
  const hiddenLayers = new Set(drawing.layers.filter((layer) => !layer.visible).map((layer) => layer.name));

  const layer: DxfVectorLayer = new VectorLayer({
    source: new VectorSource({ features }),
    style: createDxfStyle({ ...options, hiddenLayers }),
  });
  // the visibility of layers changes with the layer on the map, not with the drawing it was made from
  const layers = drawing.layers.map((drawingLayer) => ({ ...drawingLayer }));
  const info: DxfInfo = { layers, extent: drawing.extent, warnings: drawing.warnings };
  if (drawing.version) info.version = drawing.version;
  if (drawing.codePage) info.codePage = drawing.codePage;
  layer.set(DXF_INFO_PROPERTY, info);
  hiddenLayerSets.set(layer, hiddenLayers);
  return layer;
}

/** Layers, warnings and header data of the file a layer was made from; undefined for other layers. */
export function getDxfInfo(layer: { get(key: string): unknown }): DxfInfo | undefined {
  return layer.get(DXF_INFO_PROPERTY) as DxfInfo | undefined;
}

/** Shows or hides layers of the drawing (by name) on a layer made by `dxfToOl()`. */
export function setDxfLayerVisible(layer: DxfVectorLayer, names: string | string[], visible: boolean): void {
  const hiddenLayers = hiddenLayerSets.get(layer);
  const info = getDxfInfo(layer);
  if (!hiddenLayers || !info) return;
  const changed = new Set(typeof names === 'string' ? [names] : names);
  for (const drawingLayer of info.layers) {
    if (!changed.has(drawingLayer.name)) continue;
    drawingLayer.visible = visible;
    if (visible) hiddenLayers.delete(drawingLayer.name);
    else hiddenLayers.add(drawingLayer.name);
  }
  layer.changed();
}
