import Feature from 'ol/Feature.js';
import LineString from 'ol/geom/LineString.js';
import MultiLineString from 'ol/geom/MultiLineString.js';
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

  it('draws lines without a line weight at the configured width', () => {
    expect(styleOf(line(), 1, { defaultLineWidth: 2 })!.getStroke()!.getWidth()).toBe(2);
    // a line weight of the drawing still wins, down to the lower limit
    expect(styleOf(line({ lineWidth: 0.05 }), 1, { defaultLineWidth: 2, minLineWidth: 1.5 })!.getStroke()!.getWidth()).toBe(1.5);
    expect(styleOf(line(), 1, { defaultLineWidth: 0.5 })!.getStroke()!.getWidth()).toBe(1);
  });

  it('draws multi-line objects like other lines', () => {
    const edges = new Feature({ geometry: new MultiLineString([[[0, 0], [1, 0]], [[1, 1], [0, 1]]]), layer: 'A', color: [255, 0, 0], strokeWidth: 0.5 });
    const style = styleOf(edges, 0.1)!;
    expect(style.getStroke()!.getWidth()).toBe(5);
    expect(style.getZIndex()).toBeUndefined();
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

  it('draws fills under the other objects', () => {
    expect(styleOf(area('solid'))!.getZIndex()).toBe(-1);
    expect(styleOf(area('pattern'))!.getZIndex()).toBe(-1);
    expect(styleOf(line())!.getZIndex()).toBeUndefined();
  });

  it('draws the lines of a pattern hatch thin, continuous and under the other objects', () => {
    const lines = (properties: Record<string, unknown> = {}) =>
      new Feature({ geometry: new MultiLineString([[[0, 0], [1, 1]], [[0, 1], [1, 2]]]), layer: 'A', color: [0, 128, 0], hatch: 'lines', ...properties });
    const style = styleOf(lines())!;
    expect(style.getStroke()!.getColor()).toBe('rgb(0,128,0)');
    expect(style.getStroke()!.getWidth()).toBe(1);
    expect(style.getFill()).toBeNull();
    expect(style.getZIndex()).toBe(-1);
    // neither the default width of lines nor a dash pattern applies to them, a line weight does
    expect(styleOf(lines({ lineDash: [3, 1] }), 0.1, { defaultLineWidth: 3 })!.getStroke()!.getWidth()).toBe(1);
    expect(styleOf(lines({ lineDash: [3, 1] }), 0.1)!.getStroke()!.getLineDash() ?? undefined).toBeUndefined();
    expect(styleOf(lines({ lineWidth: 0.5 }))!.getStroke()!.getWidth()).toBe(2);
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

  it('writes the label of a point beside it, at a fixed size', () => {
    const point = new Feature({ geometry: new Point([0, 0]), layer: 'A', color: [255, 0, 0], pointLabel: '1024' });
    const style = createDxfStyle();
    const styles = style(point, 1) as Style[];
    expect(styles).toHaveLength(2);
    expect(styles[0].getImage()).not.toBeNull();
    const text = styles[1].getText()!;
    expect(text.getText()).toBe('1024');
    expect(text.getFont()).toBe('12px Arial, Helvetica, sans-serif');
    expect(text.getTextAlign()).toBe('left');
    expect(text.getTextBaseline()).toBe('middle');
    expect(text.getOffsetX()).toBe(4.5);
    expect(text.getFill()!.getColor()).toBe('rgb(255,0,0)');
    // the size does not follow the map scale, and the styles are made once
    expect(style(point, 100)).toBe(styles);
  });

  it('sizes and hides point labels as configured', () => {
    const point = new Feature({ geometry: new Point([0, 0]), layer: 'A', color: [255, 0, 0], pointLabel: '1024' });
    const [, sized] = createDxfStyle({ pointLabelSize: 10, pointRadius: 4, fontFamily: 'sans-serif' })(point, 1) as Style[];
    expect(sized.getText()!.getFont()).toBe('10px sans-serif');
    expect(sized.getText()!.getOffsetX()).toBe(7);
    const hidden = createDxfStyle({ pointLabelSize: 0 })(point, 1) as Style;
    expect(Array.isArray(hidden)).toBe(false);
    expect(hidden.getImage()).not.toBeNull();
  });
});

describe('halo', () => {
  const haloColor = 'rgba(255,255,255,0.8)';
  const point = (properties: Record<string, unknown> = {}) => new Feature({ geometry: new Point([0, 0]), layer: 'A', color: [255, 0, 0], ...properties });

  it('draws no outline around texts and points by default', () => {
    expect(styleOf(label(), 0.1)!.getText()!.getStroke()).toBeNull();
    const image = styleOf(point())!.getImage() as unknown as { getStroke(): unknown };
    expect(image.getStroke()).toBeNull();
  });

  it('outlines texts, points and point labels in the configured colour', () => {
    const text = styleOf(label(), 0.1, { haloColor })!.getText()!;
    expect(text.getStroke()!.getColor()).toBe(haloColor);
    expect(text.getStroke()!.getWidth()).toBe(2);
    const [dot, pointLabel] = createDxfStyle({ haloColor })(point({ pointLabel: '7' }), 1) as Style[];
    const image = dot.getImage() as unknown as { getStroke(): { getColor(): unknown; getWidth(): number } };
    expect(image.getStroke().getColor()).toBe(haloColor);
    expect(image.getStroke().getWidth()).toBe(1.5);
    expect(pointLabel.getText()!.getStroke()!.getColor()).toBe(haloColor);
    expect(pointLabel.getText()!.getStroke()!.getWidth()).toBe(3);
  });
});

describe('feature styles', () => {
  it('works as the style of a single feature', () => {
    const feature = line({ lineWidth: 0.5 });
    feature.setStyle(createDxfStyle());
    const style = feature.getStyleFunction()!(feature, 1) as Style;
    expect(style.getStroke()!.getWidth()).toBe(2);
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
