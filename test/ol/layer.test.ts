import VectorLayer from 'ol/layer/Vector.js';
import { toLonLat } from 'ol/proj.js';
import { register } from 'ol/proj/proj4.js';
import VectorSource from 'ol/source/Vector.js';
import { VERSION } from 'ol/util.js';
import proj4 from 'proj4';
import { describe, expect, it } from 'vitest';

import { DXF_INFO_PROPERTY, DxfError, dxf2ol, getDxfInfo, parseDxf, setDxfLayerVisible } from 'ol-dxf';
import { dxf, entity, fixture } from '../helpers/dxf.js';

proj4.defs('EPSG:2177', '+proj=tmerc +lat_0=0 +lon_0=18 +k=0.999923 +x_0=6500000 +y_0=0 +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs');
register(proj4);

describe('dxf2ol', () => {
  it.skipIf(!process.env.EXPECTED_OL_MAJOR)('is tested against the intended OpenLayers version', () => {
    expect(VERSION.split('.')[0]).toBe(process.env.EXPECTED_OL_MAJOR);
  });

  it('returns a vector layer with the features of the drawing', () => {
    const layer = dxf2ol(fixture('sample.dxf'));
    expect(layer).toBeInstanceOf(VectorLayer);
    expect(layer.getSource()).toBeInstanceOf(VectorSource);
    expect(layer.getSource()!.getFeatures()).toHaveLength(45);
    expect(layer.getSource()!.getExtent()).toEqual([6499990, 5799994, 6500090, 5800072]);
    expect(typeof layer.getStyleFunction()).toBe('function');
  });

  it('describes the file', () => {
    const layer = dxf2ol(fixture('sample.dxf'), { locale: 'en' });
    const info = getDxfInfo(layer)!;
    expect(layer.get(DXF_INFO_PROPERTY)).toBe(info);
    expect(info.version).toBe('AC1018');
    expect(info.codePage).toBe('ANSI_1250');
    expect(info.extent).toEqual([6499990, 5799994, 6500090, 5800072]);
    expect(info.layers.map((drawingLayer) => drawingLayer.name)).toContain('BUDYNKI');
    expect(info.warnings.map((warning) => warning.key)).toEqual([
      'warning.hatchPatternSimplified',
      'warning.blockNotFound',
      'warning.unsupportedEntity',
    ]);
    expect(getDxfInfo(new VectorLayer({}))).toBeUndefined();
  });

  it('puts the drawing on the map in the projection of the view', () => {
    const layer = dxf2ol(fixture('sample.dxf'), { dataProjection: 'EPSG:2177', featureProjection: 'EPSG:3857' });
    const [minX, minY, maxX, maxY] = layer.getSource()!.getExtent()!;
    const [longitude, latitude] = toLonLat([(minX + maxX) / 2, (minY + maxY) / 2]);
    // the sample lies on the central meridian of zone 6, 5800 km north of the equator
    expect(longitude).toBeCloseTo(18.0006, 3);
    expect(latitude).toBeCloseTo(52.33, 1);
    // the extent of the drawing itself stays in drawing coordinates
    expect(getDxfInfo(layer)!.extent).toEqual([6499990, 5799994, 6500090, 5800072]);
  });

  it('applies style options', () => {
    const layer = dxf2ol(dxf({ entities: [entity('TEXT', [10, 0], [20, 0], [40, 2], [1, 'x'])] }), { fontFamily: 'Georgia' });
    const [feature] = layer.getSource()!.getFeatures();
    const style = layer.getStyleFunction()!(feature, 0.1) as { getText(): { getFont(): string } };
    expect(style.getText().getFont()).toBe('27.9px Georgia');
  });

  it('accepts a drawing that is already parsed, and leaves it untouched', () => {
    const drawing = parseDxf(fixture('sample.dxf'));
    const layer = dxf2ol(drawing, { dataProjection: 'EPSG:2177', featureProjection: 'EPSG:3857' });
    expect(layer.getSource()!.getFeatures()).toHaveLength(drawing.shapes.length);
    expect(getDxfInfo(layer)!.warnings).toBe(drawing.warnings);

    setDxfLayerVisible(layer, 'BUDYNKI', false);
    expect(drawing.layers.find((drawingLayer) => drawingLayer.name === 'BUDYNKI')!.visible).toBe(true);
    // a second layer made from the same drawing starts from the visibility stored in the file
    const again = dxf2ol(drawing);
    expect(getDxfInfo(again)!.layers.find((drawingLayer) => drawingLayer.name === 'BUDYNKI')!.visible).toBe(true);
    expect(again.getSource()!.getExtent()).toEqual([6499990, 5799994, 6500090, 5800072]);
  });

  it('throws translated errors', () => {
    expect(() => dxf2ol('not a drawing')).toThrowError(DxfError);
    expect(() => dxf2ol('not a drawing')).toThrowError('To nie jest plik DXF.');
    expect(() => dxf2ol('not a drawing', { locale: 'en' })).toThrowError('This is not a DXF file.');
  });
});

describe('drawing layers', () => {
  const styled = (layer: ReturnType<typeof dxf2ol>, name: string) => {
    const feature = layer.getSource()!.getFeatures().find((candidate) => candidate.get('layer') === name)!;
    return layer.getStyleFunction()!(feature, 0.01);
  };

  it('does not draw layers that are turned off in the drawing', () => {
    const layer = dxf2ol(fixture('sample.dxf'));
    expect(styled(layer, 'ROBOCZA')).toBeUndefined();
    expect(styled(layer, 'BUDYNKI')).toBeDefined();
  });

  it('shows and hides layers on request', () => {
    const layer = dxf2ol(fixture('sample.dxf'));
    const revision = layer.getRevision();

    setDxfLayerVisible(layer, 'ROBOCZA', true);
    expect(styled(layer, 'ROBOCZA')).toBeDefined();
    expect(getDxfInfo(layer)!.layers.find((drawingLayer) => drawingLayer.name === 'ROBOCZA')!.visible).toBe(true);
    // the layer is redrawn
    expect(layer.getRevision()).toBeGreaterThan(revision);

    setDxfLayerVisible(layer, ['BUDYNKI', 'DZIALKI', 'NO_SUCH_LAYER'], false);
    expect(styled(layer, 'BUDYNKI')).toBeUndefined();
    expect(styled(layer, 'DZIALKI')).toBeUndefined();
    expect(styled(layer, 'OPISY')).toBeDefined();
    expect(getDxfInfo(layer)!.layers.filter((drawingLayer) => !drawingLayer.visible).map((drawingLayer) => drawingLayer.name)).toEqual(['DZIALKI', 'BUDYNKI']);
  });

  it('keeps the visibility of each layer object apart', () => {
    const first = dxf2ol(fixture('sample.dxf'));
    const second = dxf2ol(fixture('sample.dxf'));
    setDxfLayerVisible(first, 'BUDYNKI', false);
    expect(styled(first, 'BUDYNKI')).toBeUndefined();
    expect(styled(second, 'BUDYNKI')).toBeDefined();
  });

  it('ignores layers that were not made by dxf2ol', () => {
    expect(() => setDxfLayerVisible(new VectorLayer({ source: new VectorSource() }) as never, 'A', false)).not.toThrow();
  });
});
