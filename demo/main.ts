/// <reference types="vite/client" />
import 'ol/ol.css';

import type { FeatureLike } from 'ol/Feature.js';
import Map from 'ol/Map.js';
import View from 'ol/View.js';
import TileLayer from 'ol/layer/Tile.js';
import OSM from 'ol/source/OSM.js';

import {
  DxfError,
  dxfToOl,
  getDxfInfo,
  parseDxf,
  registerLocale,
  setDxfLayerVisible,
  setLocale,
  translate,
} from 'ol-dxf';
import type { DxfVectorLayer, MessageParams } from 'ol-dxf';

import sampleUrl from '../test/fixtures/sample.dxf?url';
import { demoMessages } from './messages.js';
import { PROJECTIONS, detectProjection, registerProjections } from './projections.js';
import type { DemoProjection } from './projections.js';

const MAP_PROJECTION = 'EPSG:3857';
const LANGUAGE_KEY = 'ol-dxf-demo-language';
const DEFAULT_LANGUAGE = 'pl';

const element = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const languageSelect = element<HTMLSelectElement>('language');
const fileInput = element<HTMLInputElement>('file');
const projectionSelect = element<HTMLSelectElement>('projection');
const projectionNote = element('projection-note');
const swapInput = element<HTMLInputElement>('swap');
const baseMapInput = element<HTMLInputElement>('basemap');
const zoomButton = element<HTMLButtonElement>('zoom');
const summary = element('summary');
const stats = element('stats');
const errorBox = element('error');
const warningsBox = element('warnings');
const warningList = element('warning-list');
const layersBox = element('layers');
const layerList = element('layer-list');
const layerCount = element('layer-count');
const featureHint = element('feature-hint');
const featureBox = element('feature');

/** A text of the user interface that is translated again whenever the language changes. */
interface Message {
  key: string;
  params?: MessageParams;
}

/** Everything the panel shows about the current file, kept as translatable messages. */
interface PanelState {
  summary: Message;
  /** Size of the file in bytes; formatted with the current language. */
  size?: number;
  stats?: Message;
  notes: Message[];
  error?: Message;
  warnings: Message[];
}

let language = DEFAULT_LANGUAGE;
let file: { name: string; bytes: ArrayBuffer } | undefined;
let dxfLayer: DxfVectorLayer | undefined;
let panel: PanelState = { summary: { key: 'demo.noFile' }, notes: [], warnings: [] };

// --- map ------------------------------------------------------------------------------------------------------
registerProjections();
const baseMap = new TileLayer({ source: new OSM() });
const map = new Map({
  target: 'map',
  layers: [baseMap],
  // central Poland; drawings are detailed, so the view may zoom in far beyond the base map
  view: new View({ projection: MAP_PROJECTION, center: [2130000, 6820000], zoom: 6, maxZoom: 28 }),
});

// --- translations ---------------------------------------------------------------------------------------------
registerLocale('en', demoMessages.en);
registerLocale('pl', demoMessages.pl);

const t = (message: Message) => translate(message.key, message.params);

function renderPanel(): void {
  document.documentElement.lang = language;
  document.title = translate('demo.title');
  for (const node of document.querySelectorAll<HTMLElement>('[data-i18n]')) {
    node.textContent = translate(node.dataset.i18n!);
  }
  for (const option of projectionSelect.options) {
    if (option.dataset.i18n) option.textContent = translate(option.dataset.i18n);
  }
  const size = panel.size === undefined ? '' : formatSize(panel.size);
  summary.textContent = t({ key: panel.summary.key, params: { ...panel.summary.params, size } });
  stats.hidden = !panel.stats;
  if (panel.stats) stats.textContent = t(panel.stats);
  projectionNote.hidden = panel.notes.length === 0;
  projectionNote.textContent = panel.notes.map(t).join(' ');
  errorBox.hidden = !panel.error;
  if (panel.error) errorBox.textContent = t(panel.error);
  warningsBox.hidden = panel.warnings.length === 0;
  warningList.replaceChildren(
    ...panel.warnings.map((warning) => {
      const item = document.createElement('li');
      item.textContent = t(warning);
      return item;
    }),
  );
}

function setLanguage(next: string): void {
  language = next in demoMessages ? next : DEFAULT_LANGUAGE;
  setLocale(language);
  languageSelect.value = language;
  localStorage.setItem(LANGUAGE_KEY, language);
  renderPanel();
}

// --- conversion -----------------------------------------------------------------------------------------------
function formatSize(bytes: number): string {
  const format = new Intl.NumberFormat(language, { maximumFractionDigits: 1 });
  return bytes >= 1e6 ? `${format.format(bytes / 1e6)} MB` : `${format.format(bytes / 1e3)} kB`;
}

function removeDrawing(): void {
  if (dxfLayer) map.removeLayer(dxfLayer);
  dxfLayer = undefined;
  zoomButton.disabled = true;
  layersBox.hidden = true;
  showFeature(undefined);
}

function zoomToDrawing(): void {
  const extent = dxfLayer?.getSource()?.getExtent();
  if (extent && extent.every(Number.isFinite)) map.getView().fit(extent, { padding: [40, 40, 40, 40], maxZoom: 24 });
}

function renderLayerList(): void {
  const layers = (dxfLayer && getDxfInfo(dxfLayer)?.layers.filter((layer) => layer.shapeCount > 0)) || [];
  layersBox.hidden = layers.length === 0;
  layerCount.textContent = `(${layers.length})`;
  layerList.replaceChildren(
    ...layers.map((layer) => {
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.checked = layer.visible;
      checkbox.dataset.layer = layer.name;
      checkbox.addEventListener('change', () => dxfLayer && setDxfLayerVisible(dxfLayer, layer.name, checkbox.checked));
      const swatch = document.createElement('span');
      swatch.className = 'swatch';
      swatch.style.background = `rgb(${layer.color.join(',')})`;
      const name = document.createElement('span');
      name.className = 'name';
      name.textContent = layer.name;
      const count = document.createElement('span');
      count.className = 'count';
      count.textContent = String(layer.shapeCount);
      const label = document.createElement('label');
      label.append(checkbox, swatch, name, count);
      const item = document.createElement('li');
      item.append(label);
      return item;
    }),
  );
}

function setAllLayersVisible(visible: boolean): void {
  if (!dxfLayer) return;
  const checkboxes = [...layerList.querySelectorAll<HTMLInputElement>('input[data-layer]')];
  setDxfLayerVisible(dxfLayer, checkboxes.map((checkbox) => checkbox.dataset.layer!), visible);
  for (const checkbox of checkboxes) checkbox.checked = visible;
}

function errorMessage(error: unknown): Message {
  // library errors carry a translation key, so they follow the language of the interface
  if (error instanceof DxfError) return { key: error.key, params: error.params };
  return { key: 'demo.error.unexpected', params: { message: error instanceof Error ? error.message : String(error) } };
}

/** Converts the current file with the current settings and shows the result. */
function convert(): void {
  removeDrawing();
  if (!file) return;
  const state: PanelState = { summary: { key: 'demo.noFile' }, size: file.bytes.byteLength, notes: [], warnings: [] };
  try {
    const started = performance.now();
    let drawing = parseDxf(file.bytes, { swapXY: swapInput.checked });

    let projection: DemoProjection | undefined = PROJECTIONS.find((candidate) => candidate.code === projectionSelect.value);
    if (projectionSelect.value === 'auto') {
      const detected = drawing.extent ? detectProjection(drawing.extent) : undefined;
      if (detected?.swapped) {
        swapInput.checked = !swapInput.checked;
        drawing = parseDxf(file.bytes, { swapXY: swapInput.checked });
        state.notes.push({ key: 'demo.swapXY.auto' });
      }
      projection = detected?.projection;
      state.notes.unshift(
        projection
          ? { key: 'demo.projection.detected', params: { name: projection.name } }
          : { key: 'demo.projection.undetected' },
      );
    }

    // parsing is done, so dxfToOl() only builds the layer; with a file it would do both steps in one call
    dxfLayer = dxfToOl(drawing, projection ? { dataProjection: projection.code, featureProjection: MAP_PROJECTION } : {});
    const elapsed = performance.now() - started;
    map.addLayer(dxfLayer);
    // without a coordinate system the drawing cannot be placed on the base map
    baseMap.setVisible(baseMapInput.checked && projection !== undefined);
    zoomButton.disabled = false;
    zoomToDrawing();
    renderLayerList();

    const info = getDxfInfo(dxfLayer)!;
    state.summary = {
      key: 'demo.summary',
      params: {
        name: file.name,
        version: info.version ?? translate('demo.unknown'),
        codePage: info.codePage ?? translate('demo.unknown'),
      },
    };
    state.stats = {
      key: 'demo.stats',
      params: {
        features: dxfLayer.getSource()!.getFeatures().length,
        layers: info.layers.filter((layer) => layer.shapeCount > 0).length,
        time: Math.round(elapsed),
      },
    };
    state.warnings = info.warnings.map(({ key, params }) => ({ key, params }));
  } catch (error) {
    removeDrawing();
    state.summary = { key: 'demo.summaryFailed', params: { name: file.name } };
    state.error = errorMessage(error);
    if (!(error instanceof DxfError)) console.error(error);
  }
  panel = state;
  renderPanel();
}

function load(name: string, bytes: ArrayBuffer): void {
  file = { name, bytes };
  removeDrawing();
  panel = { summary: { key: 'demo.reading' }, notes: [], warnings: [] };
  renderPanel();
  // let the browser paint the "reading" message before the conversion blocks the page
  setTimeout(convert, 30);
}

async function loadFile(selected: File | undefined): Promise<void> {
  if (selected) load(selected.name, await selected.arrayBuffer());
}

// --- clicked object -------------------------------------------------------------------------------------------
function formatValue(value: unknown): string {
  if (Array.isArray(value)) return value.map((item) => (typeof item === 'number' ? Number(item.toFixed(3)) : item)).join(', ');
  if (typeof value === 'number') return String(Number(value.toFixed(3)));
  return String(value);
}

function showFeature(feature: FeatureLike | undefined): void {
  featureBox.hidden = !feature;
  featureHint.hidden = Boolean(feature);
  if (!feature) return;
  const rows: HTMLElement[] = [];
  for (const [name, value] of Object.entries(feature.getProperties())) {
    if (name === 'geometry' || value === undefined) continue;
    const term = document.createElement('dt');
    term.textContent = name;
    const description = document.createElement('dd');
    description.textContent = formatValue(value);
    rows.push(term, description);
  }
  featureBox.replaceChildren(...rows);
}

// --- events ---------------------------------------------------------------------------------------------------
for (const option of [
  { value: 'auto', key: 'demo.projection.auto' },
  ...PROJECTIONS.map((projection) => ({ value: projection.code, label: projection.name })),
  { value: 'none', key: 'demo.projection.none' },
]) {
  const node = document.createElement('option');
  node.value = option.value;
  if ('key' in option) node.dataset.i18n = option.key;
  else node.textContent = option.label;
  projectionSelect.append(node);
}

languageSelect.addEventListener('change', () => setLanguage(languageSelect.value));
fileInput.addEventListener('change', () => {
  void loadFile(fileInput.files?.[0]);
  fileInput.value = '';
});
element('sample').addEventListener('click', async () => {
  const response = await fetch(sampleUrl);
  load('sample.dxf', await response.arrayBuffer());
});
projectionSelect.addEventListener('change', convert);
swapInput.addEventListener('change', convert);
baseMapInput.addEventListener('change', () => baseMap.setVisible(baseMapInput.checked && projectionSelect.value !== 'none'));
zoomButton.addEventListener('click', zoomToDrawing);
element('layers-all').addEventListener('click', () => setAllLayersVisible(true));
element('layers-none').addEventListener('click', () => setAllLayersVisible(false));

document.addEventListener('dragover', (event) => {
  event.preventDefault();
  document.body.classList.add('dragging');
});
document.addEventListener('dragleave', () => document.body.classList.remove('dragging'));
document.addEventListener('drop', (event) => {
  event.preventDefault();
  document.body.classList.remove('dragging');
  void loadFile(event.dataTransfer?.files[0]);
});

map.on('singleclick', (event) => {
  const feature = map.forEachFeatureAtPixel(event.pixel, (candidate) => candidate, {
    hitTolerance: 4,
    layerFilter: (layer) => layer === dxfLayer,
  });
  showFeature(feature);
});

setLanguage(new URLSearchParams(location.search).get('lang') ?? localStorage.getItem(LANGUAGE_KEY) ?? DEFAULT_LANGUAGE);

// handy in the browser console
Object.assign(window, { olDxfDemo: { map, getLayer: () => dxfLayer } });
