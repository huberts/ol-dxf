// Generates sample.dxf: a small, entirely fictional drawing that exercises every supported entity type.
// It is written the way older CAD programs write files: AC1018, texts in the ANSI_1250 code page.
// Run: node test/fixtures/make-sample.mjs
import { writeFileSync } from 'node:fs';

// PL-2000 zone 6 (EPSG:2177) coordinates of an arbitrary place
const X = 6500000;
const Y = 5800000;

const out = [];
const g = (code, value) => out.push(`${String(code).padStart(3)}\r\n${value}\r\n`);
let handle = 0x100;
const start = (type, layer, extra = () => {}) => {
  g(0, type);
  g(5, (handle++).toString(16).toUpperCase());
  if (layer !== undefined) g(8, layer);
  extra();
};
const xy = (x, y, codeX = 10) => {
  g(codeX, (X + x).toFixed(3));
  g(codeX + 10, (Y + y).toFixed(3));
};
const local = (x, y, codeX = 10) => {
  g(codeX, x);
  g(codeX + 10, y);
};

function lwpolyline(layer, vertices, { closed = false, absolute = true, extra = () => {} } = {}) {
  start('LWPOLYLINE', layer, extra);
  g(90, vertices.length);
  g(70, closed ? 1 : 0);
  for (const [x, y, bulge] of vertices) {
    if (absolute) xy(x, y);
    else local(x, y);
    if (bulge) g(42, bulge);
  }
}

function text(layer, x, y, height, value, { rotation = 0, horizontal = 0, vertical = 0 } = {}) {
  start('TEXT', layer);
  xy(x, y);
  g(40, height);
  g(1, value);
  if (rotation) g(50, rotation);
  if (horizontal) g(72, horizontal);
  if (horizontal || vertical) xy(x, y, 11);
  if (vertical) g(73, vertical);
}

function insert(layer, block, x, y, { scale = 1, rotation = 0, color } = {}) {
  start('INSERT', layer, () => color !== undefined && g(62, color));
  g(2, block);
  xy(x, y);
  g(41, scale);
  g(42, scale);
  if (rotation) g(50, rotation);
}

// ---- HEADER ------------------------------------------------------------------------------------------------
g(0, 'SECTION');
g(2, 'HEADER');
g(9, '$ACADVER');
g(1, 'AC1018');
g(9, '$DWGCODEPAGE');
g(3, 'ANSI_1250');
g(9, '$LTSCALE');
g(40, 1.0);
g(0, 'ENDSEC');

// ---- TABLES ------------------------------------------------------------------------------------------------
g(0, 'SECTION');
g(2, 'TABLES');
g(0, 'TABLE');
g(2, 'LTYPE');
for (const [name, elements] of [
  ['CONTINUOUS', []],
  ['DASHED', [3, -1]],
  ['DOTTED', [0, -2]],
  ['DASHDOT', [3, -1, 0, -1]],
]) {
  g(0, 'LTYPE');
  g(2, name);
  g(70, 0);
  g(73, elements.length);
  g(40, elements.reduce((sum, element) => sum + Math.abs(element), 0));
  for (const element of elements) g(49, element);
}
g(0, 'ENDTAB');
g(0, 'TABLE');
g(2, 'LAYER');
for (const [name, color, lineType, lineWeight] of [
  ['0', 7, 'CONTINUOUS', -3],
  ['DZIALKI', 94, 'CONTINUOUS', 18],
  ['BUDYNKI', 1, 'CONTINUOUS', 50],
  ['UZBROJENIE', 5, 'DASHED', 18],
  ['OGRODZENIA', 34, 'DASHDOT', 18],
  ['OPISY', 7, 'CONTINUOUS', 18],
  ['SYMBOLE', 30, 'CONTINUOUS', 18],
  ['ROBOCZA', -8, 'DOTTED', 18], // turned off
]) {
  g(0, 'LAYER');
  g(2, name);
  g(70, 0);
  g(62, color);
  g(6, lineType);
  g(370, lineWeight);
}
g(0, 'ENDTAB');
g(0, 'ENDSEC');

// ---- BLOCKS ------------------------------------------------------------------------------------------------
g(0, 'SECTION');
g(2, 'BLOCKS');
const block = (name, body) => {
  g(0, 'BLOCK');
  g(8, '0');
  g(2, name);
  g(70, 0);
  local(0, 0);
  body();
  g(0, 'ENDBLK');
  g(8, '0');
};
// a tree: a circle (two half-circle arcs) with a cross, everything "by block" on layer 0
block('DRZEWO', () => {
  lwpolyline('0', [[-1, 0, 1], [1, 0, 1]], { closed: true, absolute: false, extra: () => g(62, 0) });
  start('LINE', '0', () => g(62, 0));
  local(-0.5, 0);
  local(0.5, 0, 11);
  start('LINE', '0', () => g(62, 0));
  local(0, -0.5);
  local(0, 0.5, 11);
});
// a filled dot: a solid hatch with a circular polyline boundary
block('KROPKA', () => {
  start('HATCH', '0', () => g(62, 0));
  local(0, 0);
  g(2, 'SOLID');
  g(70, 1);
  g(71, 0);
  g(91, 1);
  g(92, 7);
  g(72, 1);
  g(73, 1);
  g(93, 2);
  local(-0.5, 0);
  g(42, 1);
  local(0.5, 0);
  g(42, 1);
  g(97, 0);
  g(75, 0);
  g(76, 1);
  g(98, 0);
});
// a manhole: a nested block (the dot) inside a square
block('STUDZIENKA', () => {
  lwpolyline('0', [[-1, -1], [1, -1], [1, 1], [-1, 1]], { closed: true, absolute: false, extra: () => g(62, 0) });
  start('INSERT', '0', () => g(62, 0));
  g(2, 'KROPKA');
  local(0, 0);
});
g(0, 'ENDSEC');

// ---- ENTITIES ----------------------------------------------------------------------------------------------
g(0, 'SECTION');
g(2, 'ENTITIES');

// parcels
lwpolyline('DZIALKI', [[0, 0], [40, 0], [40, 30], [0, 30]], { closed: true });
lwpolyline('DZIALKI', [[40, 0], [80, 0], [80, 30], [40, 30]], { closed: true });
lwpolyline('DZIALKI', [[0, 30], [80, 30], [80, 60], [0, 60]], { closed: true });
// a road edge as an old-style POLYLINE with an arc
start('POLYLINE', 'DZIALKI');
g(66, 1);
g(70, 0);
for (const [x, y, bulge] of [[-10, -6], [40, -6, -0.15], [90, -6]]) {
  start('VERTEX', 'DZIALKI');
  xy(x, y);
  if (bulge) g(42, bulge);
}
start('SEQEND', 'DZIALKI');

// a building with a rounded corner, filled with a light true-colour hatch that has a courtyard (a hole)
const building = [[8, 8], [28, 8], [28, 18, 0.4142], [24, 22], [8, 22]];
start('HATCH', 'BUDYNKI', () => g(420, 0xffd8d0));
local(0, 0);
g(2, 'SOLID');
g(70, 1);
g(71, 0);
g(91, 2);
g(92, 3);
g(72, 1);
g(73, 1);
g(93, building.length);
for (const [x, y, bulge] of building) {
  xy(x, y);
  g(42, bulge ?? 0);
}
g(97, 0);
g(92, 16);
g(93, 4);
for (const [[x1, y1], [x2, y2]] of [
  [[14, 12], [20, 12]],
  [[20, 12], [20, 17]],
  [[20, 17], [14, 17]],
  [[14, 17], [14, 12]],
]) {
  g(72, 1);
  xy(x1, y1);
  xy(x2, y2, 11);
}
g(97, 0);
g(75, 0);
g(76, 1);
g(98, 0);
lwpolyline('BUDYNKI', building, { closed: true });
lwpolyline('BUDYNKI', [[14, 12], [20, 12], [20, 17], [14, 17]], { closed: true, extra: () => g(370, 18) });

// a pattern hatch (a lawn) in the second parcel: drawn line by line
start('HATCH', 'DZIALKI', () => g(62, 94));
local(0, 0);
g(2, 'ANSI31');
g(70, 0);
g(71, 0);
g(91, 1);
g(92, 2);
g(72, 0);
g(73, 1);
g(93, 4);
for (const [x, y] of [[46, 5], [74, 5], [74, 25], [46, 25]]) xy(x, y);
g(97, 0);
g(75, 0);
g(76, 1);
g(52, 0);
g(41, 1);
g(77, 0);
g(78, 1);
g(53, 45);
g(43, 0);
g(44, 0);
g(45, -2.2);
g(46, 2.2);
g(79, 0);
g(98, 0);

// utilities: a dashed water pipe (line type by layer), a dotted cable, a fence
lwpolyline('UZBROJENIE', [[-10, -3], [30, -3], [34, 4], [34, 26]]);
lwpolyline('UZBROJENIE', [[34, 26], [60, 45]], { extra: () => { g(6, 'DOTTED'); g(62, 6); g(48, 0.5); } });
lwpolyline('OGRODZENIA', [[2, 32], [78, 32], [78, 58], [2, 58]], { closed: true });
start('LINE', 'UZBROJENIE', () => g(6, 'CONTINUOUS'));
xy(60, 45);
xy(60, 60, 11);
start('CIRCLE', 'UZBROJENIE', () => g(6, 'CONTINUOUS'));
xy(60, 45);
g(40, 1.5);
start('ARC', 'OGRODZENIA', () => g(6, 'CONTINUOUS'));
xy(40, 32);
g(40, 4);
g(50, 0);
g(51, 180);

// symbols: block inserts (scaled, rotated, coloured), survey points, an arrow
insert('SYMBOLE', 'DRZEWO', 10, 45);
insert('SYMBOLE', 'DRZEWO', 22, 50, { scale: 1.5 });
insert('SYMBOLE', 'DRZEWO', 68, 42, { scale: 2, color: 3 });
insert('UZBROJENIE', 'STUDZIENKA', 34, 4, { scale: 0.8, rotation: 45 });
insert('UZBROJENIE', 'STUDZIENKA', 34, 26, { scale: 0.8 });
insert('SYMBOLE', 'BRAK_BLOKU', 50, 50);
for (const [x, y, number] of [[0, 0, '101'], [40, 0, '102'], [80, 0], [0, 30], [40, 30], [80, 30], [0, 60], [80, 60]]) {
  start('POINT', 'DZIALKI', () => g(62, 1));
  xy(x, y);
  // the number of a survey point, the way some surveying programs store it: in extended data
  if (number) {
    g(1001, 'GEODEZJA');
    g(1000, number);
  }
}
start('SOLID', 'SYMBOLE');
xy(86, 50);
xy(90, 50, 11);
xy(88, 58, 12);
xy(88, 58, 13);
// an arrow drawn as one polyline of variable width: a shaft and a head that narrows to zero
start('LWPOLYLINE', 'SYMBOLE');
g(90, 3);
g(70, 0);
xy(84, 38);
g(40, 0.4);
g(41, 0.4);
xy(84, 44);
g(40, 1.6);
g(41, 0);
xy(84, 47);

// curves: a pond (an ellipse) and a path (a spline)
start('ELLIPSE', 'SYMBOLE', () => g(62, 5));
xy(25, 40);
local(5, 0, 11);
g(40, 0.6);
g(41, 0);
g(42, 6.283185307179586);
start('SPLINE', 'SYMBOLE');
g(70, 8);
g(71, 3);
g(72, 8);
g(73, 4);
for (const knot of [0, 0, 0, 0, 1, 1, 1, 1]) g(40, knot);
for (const [x, y] of [[4, 34], [12, 40], [20, 36], [30, 44]]) xy(x, y);

// annotations: a leader pointing at the big tree, and a dimension that has no block, so only its text is drawn
start('LEADER', 'OPISY');
g(3, 'STANDARD');
g(71, 1);
g(76, 3);
for (const [x, y] of [[68, 42], [74, 48], [78, 48]]) xy(x, y);
start('DIMENSION', 'OPISY');
xy(40, -2);
xy(60, -2, 11);
g(70, 0);
g(42, 40);
g(50, 0);

// texts
text('OPISY', 20, 3, 1.8, '12/3', { horizontal: 4, vertical: 0 });
text('OPISY', 60, 3, 1.8, '12/4', { horizontal: 1, vertical: 2 });
text('OPISY', 40, 52, 1.8, '12/5', { horizontal: 1, vertical: 2 });
text('OPISY', 10, -5, 1.5, 'ul. Żółwia', {});
text('OPISY', 33, 8, 1.0, 'w%%c100', { rotation: 90 });
text('OPISY', 18, 15, 1.2, 'm2', { horizontal: 4 });
text('OPISY', 88, 59, 1.5, 'N', { horizontal: 1, vertical: 1 });
start('MTEXT', 'OPISY');
xy(0, 72);
g(40, 2.5);
g(71, 1);
g(1, '{\\fArial|b1|i0;Mapa przykładowa}\\PObręb: Zażółć Gęślą\\Pskala 1:500');

// things that are skipped: an unsupported entity, an object on a layer that is turned off, paper space
start('IMAGE', 'SYMBOLE');
xy(50, 40);
start('LINE', 'ROBOCZA');
xy(0, 0);
xy(80, 60, 11);
start('VIEWPORT', '0', () => g(67, 1));
local(128.5, 97.5);
g(40, 314.2);
g(41, 222.2);

g(0, 'ENDSEC');
g(0, 'EOF');

// ---- write as Windows-1250 ---------------------------------------------------------------------------------
// noinspection NonAsciiCharacters
const WINDOWS_1250 = {
  ą: 0xb9, ć: 0xe6, ę: 0xea, ł: 0xb3, ń: 0xf1, ó: 0xf3, ś: 0x9c, ź: 0x9f, ż: 0xbf,
  Ą: 0xa5, Ć: 0xc6, Ę: 0xca, Ł: 0xa3, Ń: 0xd1, Ó: 0xd3, Ś: 0x8c, Ź: 0x8f, Ż: 0xaf,
};
const content = out.join('');
const bytes = Uint8Array.from(content, (character) => {
  const code = WINDOWS_1250[character] ?? character.charCodeAt(0);
  if (code > 255) throw new Error(`Character ${character} is not in the code page`);
  return code;
});
writeFileSync(new URL('./sample.dxf', import.meta.url), bytes);
console.log(`sample.dxf: ${bytes.length} bytes`);
