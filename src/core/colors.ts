import type { Rgb } from './types.js';

/** AutoCAD Color Index values with a special meaning. */
export const ACI_BY_BLOCK = 0;
export const ACI_FOREGROUND = 7;
export const ACI_BY_LAYER = 256;

const BASIC_COLORS: Rgb[] = [
  [0, 0, 0], // 0: "by block", never looked up
  [255, 0, 0],
  [255, 255, 0],
  [0, 255, 0],
  [0, 255, 255],
  [0, 0, 255],
  [255, 0, 255],
  [255, 255, 255], // 7: white or black, depending on the background — replaced by the foreground colour
  [65, 65, 65],
  [128, 128, 128],
];

const GRAYS: Rgb[] = [
  [51, 51, 51],
  [80, 80, 80],
  [105, 105, 105],
  [130, 130, 130],
  [190, 190, 190],
  [255, 255, 255],
];

/** Brightness of the five shades of each hue; every shade has a full and a half-saturated variant. */
const SHADES = [255, 204, 153, 127, 76];

/** Red, green and blue fractions of hue number 0–23 (steps of 15°, starting at red). */
function hueFractions(hue: number): Rgb {
  const fraction = (hue % 4) / 4;
  switch (Math.floor(hue / 4)) {
    case 0:
      return [1, fraction, 0];
    case 1:
      return [1 - fraction, 1, 0];
    case 2:
      return [0, 1, fraction];
    case 3:
      return [0, 1 - fraction, 1];
    case 4:
      return [fraction, 0, 1];
    default:
      return [1, 0, 1 - fraction];
  }
}

/**
 * The palette is regular: indices 10–249 are 24 hues × 5 shades × 2 saturations, so it is computed
 * instead of being stored as a table of 256 entries.
 */
function buildPalette(): Rgb[] {
  const palette: Rgb[] = [...BASIC_COLORS];
  for (let index = 10; index < 250; index++) {
    const fractions = hueFractions(Math.floor((index - 10) / 10));
    const shade = SHADES[Math.floor((index % 10) / 2)];
    const halfSaturated = index % 2 === 1;
    palette.push(
      fractions.map((fraction) => Math.floor(shade * (halfSaturated ? 0.5 + fraction / 2 : fraction))) as Rgb,
    );
  }
  return palette.concat(GRAYS);
}

const PALETTE = buildPalette();

/** Colour of an AutoCAD Color Index (1–255); indices outside the palette give the foreground colour. */
export function aciColor(index: number, foreground: Rgb = [0, 0, 0]): Rgb {
  if (index === ACI_FOREGROUND || !Number.isInteger(index) || index < 1 || index > 255) return [...foreground];
  return [...PALETTE[index]];
}

/** Colour of a 24-bit true colour value (group code 420): `0xRRGGBB`. */
export function trueColor(value: number): Rgb {
  return [(value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff];
}
