import Feature from 'ol/Feature.js';
import LineString from 'ol/geom/LineString.js';
import Point from 'ol/geom/Point.js';
import Polygon from 'ol/geom/Polygon.js';
import type Fill from 'ol/style/Fill.js';
import type Style from 'ol/style/Style.js';
import { describe, expect, it } from 'vitest';

import { createDxfStyle } from 'ol-dxf';
import type { DxfStyleOptions } from 'ol-dxf';

const line = (properties: Record<string, unknown> = {}) =>
  new Feature({ geometry: new LineString([[0, 0], [10, 0]]), layer: 'A', color: [255, 0, 0], ...properties });
const label = (properties: Record<string, unknown> = {}) =>
  new Feature({ geometry: new Point([0, 0]), layer: 'A', color: [0, 0, 255], text: 'Label', textHeight: 2, textRotation: 0, textAlign: 'left', textBaseline: 'alphabetic', ...properties });

function styleOf(feature: Feature, resolution = 1, options?: DxfStyleOptions): Style | undefined {
  return createDxfStyle(options)(feature, resolution) as Style | undefined;
}

describe('lines', () => {
  it('draws a thin solid line in the colour of the object by default', () => {
    const stroke = styleOf(line())!.getStroke()!;
    expect(stroke.getColor()).toBe('rgb(255,0,0)');
    expect(stroke.getWidth()).toBe(1);
    expect(stroke.getLineDash() ?? undefined).toBeUndefined();
  });

  it('converts line weights from millimetres to pixels, with a lower limit', () => {
    expect(styleOf(line({ lineWidth: 0.5 }))!.getStroke()!.getWidth()).toBe(2);
    expect(styleOf(line({ lineWidth: 1 }))!.getStroke()!.getWidth()).toBe(4);
    expect(styleOf(line({ lineWidth: 0.05 }))!.getStroke()!.getWidth()).toBe(1);
    expect(styleOf(line({ lineWidth: 0.05 }), 1, { minLineWidth: 2 })!.getStroke()!.getWidth()).toBe(2);
  });

  it('grows wide polylines with the zoom', () => {
    const wide = line({ strokeWidth: 0.5 });
    expect(styleOf(wide, 1)!.getStroke()!.getWidth()).toBe(1);
    expect(styleOf(wide, 0.1)!.getStroke()!.getWidth()).toBe(5);
  });

  it('converts dash patterns from map units to pixels', () => {
    const dashed = line({ lineDash: [3, 1] });
    expect(styleOf(dashed, 0.1)!.getStroke()!.getLineDash()).toEqual([30, 10]);
    expect(styleOf(dashed, 0.25)!.getStroke()!.getLineDash()).toEqual([12, 4]);
    expect(styleOf(dashed, 0.1)!.getStroke()!.getLineCap()).toBe('butt');
  });

  it('draws a line solid when its pattern would be too fine to see', () => {
    expect(styleOf(line({ lineDash: [3, 1] }), 1)!.getStroke()!.getLineDash() ?? undefined).toBeUndefined();
  });

  it('gives dots the width of the line', () => {
    expect(styleOf(line({ lineDash: [0, 2] }), 0.1)!.getStroke()!.getLineDash()).toEqual([1, 20]);
    expect(styleOf(line({ lineDash: [0, 2], lineWidth: 0.5 }), 0.1)!.getStroke()!.getLineDash()).toEqual([2, 20]);
  });

  it('shares styles between objects that look the same', () => {
    const style = createDxfStyle();
    expect(style(line(), 1)).toBe(style(line(), 1));
    expect(style(line(), 1)).not.toBe(style(line({ color: [0, 255, 0] }), 1));
    expect(style(line({ lineDash: [3, 1] }), 0.1)).not.toBe(style(line({ lineDash: [3, 1] }), 0.2));
  });
});

describe('fills and points', () => {
  const area = (hatch: string) =>
    new Feature({ geometry: new Polygon([[[0, 0], [1, 0], [1, 1], [0, 0]]]), layer: 'A', color: [0, 128, 0], hatch });

  it('fills solid hatches without an outline', () => {
    const style = styleOf(area('solid'))!;
    expect(style.getFill()!.getColor()).toBe('rgb(0,128,0)');
    expect(style.getStroke()).toBeNull();
  });

  it('draws pattern hatches translucent', () => {
    expect(styleOf(area('pattern'))!.getFill()!.getColor()).toBe('rgba(0,128,0,0.15)');
    expect(styleOf(area('pattern'), 1, { patternFillOpacity: 0.5 })!.getFill()!.getColor()).toBe('rgba(0,128,0,0.5)');
  });

  it('draws points as small dots', () => {
    const point = new Feature({ geometry: new Point([0, 0]), layer: 'A', color: [255, 0, 0] });
    const image = styleOf(point)!.getImage() as unknown as { getRadius(): number; getFill(): Fill };
    expect(image.getRadius()).toBe(1.5);
    expect(image.getFill().getColor()).toBe('rgb(255,0,0)');
    const bigger = styleOf(point, 1, { pointRadius: 4 })!.getImage() as unknown as { getRadius(): number };
    expect(bigger.getRadius()).toBe(4);
  });
});

describe('texts', () => {
  it('sizes letters in map units, so that texts scale with the map', () => {
    // capital letters 2 units high at 0.1 units per pixel are 20 pixels high
    const text = styleOf(label(), 0.1)!.getText()!;
    expect(text.getText()).toBe('Label');
    expect(text.getFont()).toBe('27.9px Arial, Helvetica, sans-serif');
    expect(text.getFill()!.getColor()).toBe('rgb(0,0,255)');
    expect(styleOf(label(), 0.05)!.getText()!.getFont()).toBe('55.9px Arial, Helvetica, sans-serif');
  });

  it('uses the configured font', () => {
    expect(styleOf(label(), 0.1, { fontFamily: 'Georgia' })!.getText()!.getFont()).toBe('27.9px Georgia');
  });

  it('does not draw texts that would be too small to read', () => {
    expect(styleOf(label(), 1)).toBeUndefined();
    expect(styleOf(label(), 0.5)).toBeDefined();
    expect(styleOf(label(), 0.5, { minTextSize: 5 })).toBeUndefined();
    expect(styleOf(label({ textHeight: undefined }), 0.1)).toBeUndefined();
  });

  it('turns counter-clockwise rotations into the clockwise ones of OpenLayers and follows the view', () => {
    const text = styleOf(label({ textRotation: 90 }), 0.1)!.getText()!;
    expect(text.getRotation()).toBeCloseTo(-Math.PI / 2);
    expect(text.getRotateWithView()).toBe(true);
  });

  it('passes the alignment on', () => {
    const text = styleOf(label({ textAlign: 'center', textBaseline: 'middle' }), 0.1)!.getText()!;
    expect(text.getTextAlign()).toBe('center');
    expect(text.getTextBaseline()).toBe('middle');
  });

  it('reuses the style of a text until the resolution changes', () => {
    const style = createDxfStyle();
    const feature = label();
    const first = style(feature, 0.1);
    expect(style(feature, 0.1)).toBe(first);
    expect(style(feature, 0.2)).not.toBe(first);
  });
});

describe('hidden layers', () => {
  it('skips objects of hidden layers, following later changes of the set', () => {
    const hiddenLayers = new Set(['A']);
    const style = createDxfStyle({ hiddenLayers });
    expect(style(line(), 1)).toBeUndefined();
    expect(style(label(), 0.1)).toBeUndefined();
    expect(style(line({ layer: 'B' }), 1)).toBeDefined();
    hiddenLayers.delete('A');
    expect(style(line(), 1)).toBeDefined();
  });
});
