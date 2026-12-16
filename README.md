# ol-dxf

Convert DXF drawings into [OpenLayers](https://openlayers.org/) vector layers.

```ts
import { dxf2ol } from 'ol-dxf';

const layer = dxf2ol(await file.arrayBuffer(), {
  dataProjection: 'EPSG:2177',     // coordinate system of the drawing
  featureProjection: 'EPSG:3857',  // coordinate system of the map view
});
map.addLayer(layer);
```

- **Looks like the drawing.** Colours, line types, line weights, polyline widths, fills and texts are
  resolved (by layer, by block) and drawn by a ready style function.
- **Lean.** No runtime dependencies; OpenLayers is a peer dependency. Under 50 kB packed, and the
  OpenLayers-free core is a 23 kB UMD file (9 kB gzipped).
- **Two parts.** `ol-dxf/core` reads a DXF into plain shapes and knows nothing about OpenLayers, so it can
  feed any map library (including OpenLayers 2). `ol-dxf` adds the OpenLayers adapter.
- **Translated messages.** Errors and warnings carry a translation key, and come with English and Polish
  texts. More languages can be registered.
- **TypeScript**, with tests run against OpenLayers 6 and the current OpenLayers.

## Installation

```sh
npm install ol-dxf
```

OpenLayers 6.9 or newer has to be installed in the application (`ol` is a peer dependency).

## Usage

### A layer from a file

```ts
import { dxf2ol, getDxfInfo, DxfError } from 'ol-dxf';

input.addEventListener('change', async () => {
  const file = input.files[0];
  try {
    const layer = dxf2ol(await file.arrayBuffer(), {
      dataProjection: 'EPSG:2177',
      featureProjection: map.getView().getProjection(),
    });
    map.addLayer(layer);
    map.getView().fit(layer.getSource().getExtent());

    for (const warning of getDxfInfo(layer).warnings) console.warn(warning.message);
  } catch (error) {
    if (error instanceof DxfError) alert(error.message); // already translated
    else throw error;
  }
});
```

Pass the content of the file as an `ArrayBuffer` (or a typed array) rather than as a string: texts are
then decoded with the code page stored in the drawing (`$DWGCODEPAGE`, for example `ANSI_1250`; UTF-8
since AutoCAD 2007), so national characters come out right.

`dxf2ol()` returns a regular `ol/layer/Vector` with a source and a style. Use `dxf2features()` to get only
the features, and `createDxfStyle()` to draw them on a layer of your own:

```ts
import { dxf2features, createDxfStyle } from 'ol-dxf';

const features = dxf2features(bytes, { dataProjection: 'EPSG:2177', featureProjection: 'EPSG:3857' });
const layer = new VectorLayer({ source: new VectorSource({ features }), style: createDxfStyle() });
```

### Coordinate systems

A DXF file does not say which coordinate reference system it uses, so the application has to. The
library does not depend on proj4: `dataProjection` and `featureProjection` only have to be known to
OpenLayers. For most systems that means registering them once:

```ts
import proj4 from 'proj4';
import { register } from 'ol/proj/proj4.js';

proj4.defs('EPSG:2177', '+proj=tmerc +lat_0=0 +lon_0=18 +k=0.999923 +x_0=6500000 +y_0=0 +ellps=GRS80 +units=m +no_defs');
register(proj4);
```

Without the two options the coordinates of the drawing are used as they are. Text heights, dash lengths
and polyline widths are rescaled together with the geometry, and text rotations follow the grid
convergence of the projection.

Some drawings store northing in X and easting in Y. `swapXY: true` swaps the axes of all coordinates
(and mirrors text rotations accordingly).

### Layers of the drawing

```ts
import { getDxfInfo, setDxfLayerVisible } from 'ol-dxf';

const info = getDxfInfo(layer);
// info.layers:   [{ name, color, lineType, lineWeight, visible, shapeCount }, ...]
// info.warnings: [{ key, params, message }, ...]
// info.version, info.codePage, info.extent (in drawing coordinates)

setDxfLayerVisible(layer, 'BUILDINGS', false);
setDxfLayerVisible(layer, ['A', 'B'], true);
```

Layers that are turned off or frozen in the drawing, and the non-plotting `Defpoints` layer, are not
drawn initially. Their features are in the source, so they can be shown with `setDxfLayerVisible()`.

### Options of `dxf2ol()`

| Option | Default | Meaning |
| --- | --- | --- |
| `dataProjection` | – | Coordinate system of the drawing. |
| `featureProjection` | – | Coordinate system of the map view. |
| `swapXY` | `false` | Swap the axes of every coordinate. |
| `encoding` | from the file | Forces the text encoding of a binary input (a `TextDecoder` label such as `windows-1250`). |
| `locale` | `setLocale()` | Language of errors and warnings of this call. |
| `foregroundColor` | `[0, 0, 0]` | Replaces AutoCAD colour 7, which is black on a light background and white on a dark one. |
| `circleSegments` | `72` | Number of segments that approximate a full circle. |
| `fontFamily` | `Arial, Helvetica, sans-serif` | CSS font family of texts. |
| `minTextSize` | `3` | Texts with letters lower than this many pixels are not drawn. |
| `minLineWidth` | `1` | Lower limit of line widths, in pixels. |
| `pointRadius` | `1.5` | Radius of POINT entities, in pixels. |
| `patternFillOpacity` | `0.15` | Opacity of pattern hatches (see [Limitations](#limitations)). |

`dxf2ol()` also accepts a drawing that was already read with `parseDxf()`, for example to look at its
extent before choosing a projection.

### Feature properties

Every feature describes its appearance in properties, so the features can be restyled, filtered or
queried without the library:

| Property | Features | Meaning |
| --- | --- | --- |
| `layer` | all | Name of the drawing layer. |
| `color` | all | `[r, g, b]`, already resolved (never "by layer"). |
| `entity` | all | DXF entity type, e.g. `LWPOLYLINE`. |
| `handle` | all | Handle of the top-level entity. All parts of one block insert share it. |
| `block` | block content | Name of the inserted block. |
| `lineDash` | lines | Dash pattern in map units; absent for continuous lines. |
| `lineWidth` | lines | Line weight in millimetres; absent for the default weight. |
| `strokeWidth` | polylines | Constant width of a polyline in map units. |
| `hatch` | polygons | `solid` or `pattern`. |
| `hatchPattern` | polygons | Name of the hatch pattern. |
| `text` | texts | Content; lines are separated with `\n`. Geometry is the anchor point. |
| `textHeight` | texts | Height of capital letters in map units. |
| `textRotation` | texts | Degrees, counter-clockwise from the X axis of the map. |
| `textAlign`, `textBaseline` | texts | Which point of the text the anchor is. |

## Messages and languages

Problems are reported with translation keys. A fatal problem throws a `DxfError` (`key`, `params` and a
translated `message`); a problem that does not stop the conversion becomes a warning in
`getDxfInfo(layer).warnings` (or `drawing.warnings`), with the same three fields.

```ts
import { setLocale, registerLocale, translate } from 'ol-dxf';

setLocale('en');                     // the default language is Polish ('pl')
translate('error.notDxf');           // 'This is not a DXF file.'

registerLocale('de', { 'error.notDxf': 'Dies ist keine DXF-Datei.' /* ... */ });
```

English and Polish are built in; missing texts of a registered language fall back to English. An
application with its own translation mechanism can ignore `message` and translate `key` with `params`
itself. The keys are listed in [`src/core/i18n/en.ts`](src/core/i18n/en.ts):

| Key | Parameters |
| --- | --- |
| `error.unsupportedInput`, `error.emptyInput`, `error.binaryDxf`, `error.dwgNotSupported`, `error.notDxf`, `error.noEntitiesSection` | – |
| `error.invalidGroupCode` | `line` |
| `error.unknownProjection` | `code` |
| `warning.unsupportedEntity` | `type`, `count` |
| `warning.hatchPatternSimplified` | `count` |
| `warning.blockNotFound` | `name`, `count` |
| `warning.blockNestingTooDeep` | `depth`, `count` |
| `warning.unknownCodePage` | `codePage`, `encoding` |
| `warning.noDrawableEntities` | – |

## The core, without OpenLayers

`ol-dxf/core` does all the DXF work and returns plain data: blocks are expanded, curves are turned into
short segments, and colours, line types and line weights are resolved.

```ts
import { parseDxf } from 'ol-dxf/core';

const drawing = parseDxf(bytes, { locale: 'en' });
// drawing.shapes: { type: 'point' | 'polyline' | 'polygon' | 'text', layer, color, ... }[]
// drawing.layers, drawing.extent, drawing.warnings, drawing.version, drawing.codePage
```

The shapes are described in [`src/core/types.ts`](src/core/types.ts).

For applications without a bundler the package contains a UMD build of the core,
`dist/ol-dxf-core.umd.js`. It works as an AMD module (RequireJS) and as a plain script, which defines the
global `olDxfCore`. This is the way to use the library with OpenLayers 2:

```js
var drawing = olDxfCore.parseDxf(arrayBuffer);
var features = [];
drawing.shapes.forEach(function (shape) {
  if (shape.type !== 'polyline') return; // points, polygons and texts are converted likewise
  var points = shape.points.map(function (p) { return new OpenLayers.Geometry.Point(p[0], p[1]); });
  if (shape.closed) points.push(points[0].clone());
  features.push(new OpenLayers.Feature.Vector(new OpenLayers.Geometry.LineString(points), {
    layer: shape.layer,
    color: 'rgb(' + shape.color.join(',') + ')'
  }));
});
```

## What is supported

- Text (ASCII) DXF of any version. Binary DXF and DWG are detected and reported with an error.
- Entities: `POINT`, `LINE`, `LWPOLYLINE` and `POLYLINE` (with bulge arcs and constant width), `CIRCLE`,
  `ARC`, `TEXT`, `MTEXT`, `INSERT` (scale, rotation, arrays, nested blocks, visible attributes), `HATCH`
  (polyline and edge boundaries, islands), `SOLID`, `TRACE`.
- Appearance: AutoCAD colour index and true colours, by-layer and by-block resolution, line types with
  `$LTSCALE` and entity scale, line weights, layer visibility.
- Extrusion directions (object coordinate systems), so mirrored entities are placed correctly.
- Text codes: `%%d`, `%%p`, `%%c`, `\U+XXXX`, and the formatting codes of `MTEXT`.
- Only model space is read; paper space layouts are skipped.

### Limitations

- Other entities (`ELLIPSE`, `SPLINE`, `DIMENSION`, `LEADER`, `IMAGE`, ...) are skipped. Each skipped type
  is reported once in a warning, with the number of objects.
- Pattern hatches are drawn as a translucent fill in the colour of the hatch, not as the pattern.
- Texts use one font family for the whole drawing. Text styles, width factors, oblique angles and the
  formatting inside `MTEXT` (fonts, colours, stacked fractions) are not reproduced, and `MTEXT` is not
  wrapped to its box width.
- Line types with shapes or texts are drawn as plain dash patterns.
- Variable polyline widths are not supported; the constant width is.
- 3D drawings are flattened to the XY plane.

## Compatibility

- OpenLayers 6.9 and newer. The test suite runs against OpenLayers 6.15 and the current OpenLayers 10.
  The TypeScript declarations are written against the current OpenLayers; with older versions the
  generic parameters of `DxfVectorLayer` may need a cast.
- The published code is ES2017 ES modules without newer syntax, so it also bundles with webpack 4
  (verified with webpack 4.47 and OpenLayers 6.15.1). `ol-dxf/core` resolves there through
  [`core/package.json`](core/package.json), because webpack 4 does not read the `exports` field.
- Decoding of binary input needs `TextDecoder` with legacy encodings, which browsers and Node.js have.

## Development

```sh
npm install
npm test            # unit tests, run against the current OpenLayers and against OpenLayers 6
npm run typecheck
npm run build       # dist/: ES modules, type declarations and the UMD build of the core
npm run dev         # the demo application
npm run build:demo  # static build of the demo in demo-dist/
```

The demo ([`demo/`](demo)) loads any DXF (file dialog or drag and drop) and shows it on a map: with an
OpenStreetMap base layer, a choice of the coordinate system (detected automatically for the Polish
PL-2000 and PL-1992 systems), axis swapping, a list of drawing layers, the properties of a clicked
object, and a language switch. The file is processed in the browser and is not sent anywhere; note that
the base map requests tiles for the area of the drawing, and can be turned off.

Tests use small synthetic drawings: those built in the tests with `test/helpers/dxf.ts`, and
`test/fixtures/sample.dxf`, which is generated by `test/fixtures/make-sample.mjs`. To check real
drawings that cannot be published, point `OL_DXF_SAMPLES` at a directory with DXF files; every file
is then parsed in an additional test. The `samples/` directory is ignored by git for this purpose.

```sh
OL_DXF_SAMPLES=samples npm test
```

The layout of the sources:

```
src/core/   DXF reader without dependencies: decoding, groups, tables, blocks, entities, i18n
src/ol/     OpenLayers adapter: features, style, layer
demo/       demo application (Vite)
test/       tests (Vitest)
```

## Licence

[MIT](LICENSE)
