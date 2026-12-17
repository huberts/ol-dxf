import { runInNewContext } from 'node:vm';

import { describe, expect, it } from 'vitest';

import { DxfError, parseDxf } from 'ol-dxf';
import type { MessageKey } from 'ol-dxf';
import { dxf, entity } from '../helpers/dxf.js';

const POINT = entity('POINT', [10, 1], [20, 2]);

/** Bytes of a text in a single-byte encoding given as a map of the non-ASCII characters. */
function encode(text: string, table: Record<string, number> = {}): Uint8Array {
  return Uint8Array.from(text, (character) => table[character] ?? character.charCodeAt(0));
}

function errorKey(run: () => unknown): MessageKey | undefined {
  try {
    run();
  } catch (error) {
    if (error instanceof DxfError) return error.key;
    throw error;
  }
  return undefined;
}

describe('input', () => {
  const label = (text: string, header: [number, string][]) =>
    dxf({ header, entities: [entity('TEXT', [10, 0], [20, 0], [40, 1], [1, text])] });
  const firstText = (input: Parameters<typeof parseDxf>[0], encoding?: string) => {
    const shape = parseDxf(input, { encoding }).shapes[0];
    return shape.type === 'text' ? shape.text : undefined;
  };

  it('reads a string as it is', () => {
    expect(firstText(label('Żółw', [[9, '$ACADVER'], [1, 'AC1018']]))).toBe('Żółw');
  });

  it('decodes bytes with the code page of the drawing', () => {
    const header: [number, string][] = [[9, '$ACADVER'], [1, 'AC1018'], [9, '$DWGCODEPAGE'], [3, 'ANSI_1250']];
    // noinspection NonAsciiCharacters
    const bytes = encode(label('Żółw', header), { Ż: 0xaf, ó: 0xf3, ł: 0xb3 });
    expect(firstText(bytes)).toBe('Żółw');
    expect(firstText(bytes.buffer as ArrayBuffer)).toBe('Żółw');
    expect(firstText(new DataView(bytes.buffer))).toBe('Żółw');
  });

  it('decodes Western European drawings too', () => {
    const header: [number, string][] = [[9, '$ACADVER'], [1, 'AC1015'], [9, '$DWGCODEPAGE'], [3, 'ANSI_1252']];
    // noinspection NonAsciiCharacters
    expect(firstText(encode(label('Straße', header), { ß: 0xdf }))).toBe('Straße');
  });

  it('reads files since AutoCAD 2007 as UTF-8, whatever their code page', () => {
    const header: [number, string][] = [[9, '$ACADVER'], [1, 'AC1027'], [9, '$DWGCODEPAGE'], [3, 'ANSI_1250']];
    expect(firstText(new TextEncoder().encode(label('Żółw', header)))).toBe('Żółw');
  });

  it('without a code page prefers UTF-8 and falls back to Windows-1250', () => {
    const header: [number, string][] = [[9, '$ACADVER'], [1, 'AC1009']];
    expect(firstText(new TextEncoder().encode(label('Żółw', header)))).toBe('Żółw');
    // noinspection NonAsciiCharacters
    expect(firstText(encode(label('Żółw', header), { Ż: 0xaf, ó: 0xf3, ł: 0xb3 }))).toBe('Żółw');
  });

  it('warns about a code page it does not know', () => {
    const header: [number, string][] = [[9, '$ACADVER'], [1, 'AC1009'], [9, '$DWGCODEPAGE'], [3, 'DOS852']];
    // noinspection NonAsciiCharacters
    const drawing = parseDxf(encode(label('Żółw', header), { Ż: 0xaf, ó: 0xf3, ł: 0xb3 }), { locale: 'en' });
    expect(drawing.warnings.map((warning) => warning.key)).toEqual(['warning.unknownCodePage']);
    expect(drawing.warnings[0].message).toBe('Unknown code page "DOS852"; texts were decoded as windows-1250.');
  });

  it('lets the caller force an encoding', () => {
    const header: [number, string][] = [[9, '$ACADVER'], [1, 'AC1018'], [9, '$DWGCODEPAGE'], [3, 'ANSI_1252']];
    // noinspection NonAsciiCharacters
    const bytes = encode(label('Żółw', header), { Ż: 0xaf, ó: 0xf3, ł: 0xb3 });
    expect(firstText(bytes, 'windows-1250')).toBe('Żółw');
  });

  it('accepts LF, CRLF and CR line endings, a byte order mark and padded group codes', () => {
    const text = dxf({ entities: [POINT] });
    for (const variant of [text, text.replace(/\n/g, '\r\n'), text.replace(/\n/g, '\r'), `﻿${text}`, `${text}\n\n`]) {
      expect(parseDxf(variant).shapes).toHaveLength(1);
    }
  });

  it('reports the header data', () => {
    const drawing = parseDxf(dxf({ header: [[9, '$ACADVER'], [1, 'AC1018'], [9, '$DWGCODEPAGE'], [3, 'ANSI_1250']] }));
    expect(drawing.version).toBe('AC1018');
    expect(drawing.codePage).toBe('ANSI_1250');
  });
});

describe('invalid input', () => {
  it('rejects empty input', () => {
    expect(errorKey(() => parseDxf(''))).toBe('error.emptyInput');
    expect(errorKey(() => parseDxf('  \n \n'))).toBe('error.emptyInput');
    expect(errorKey(() => parseDxf(new Uint8Array(0)))).toBe('error.emptyInput');
  });

  it('rejects files that are not DXF', () => {
    expect(errorKey(() => parseDxf('<?xml version="1.0"?>\n<gml:FeatureCollection/>\n'))).toBe('error.notDxf');
    expect(errorKey(() => parseDxf('just one line'))).toBe('error.notDxf');
  });

  it('rejects binary DXF and DWG files with a hint', () => {
    expect(errorKey(() => parseDxf(encode('AutoCAD Binary DXF\r\n\u001a\u0000')))).toBe('error.binaryDxf');
    expect(errorKey(() => parseDxf(encode('AC1018\u0000\u0000\u0000\u0000\u0000')))).toBe('error.dwgNotSupported');
  });

  it('points at the damaged line', () => {
    const damaged = '  0\nSECTION\n  2\nENTITIES\nabc\nLINE\n';
    try {
      parseDxf(damaged, { locale: 'en' });
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(DxfError);
      expect((error as DxfError).key).toBe('error.invalidGroupCode');
      expect((error as DxfError).params).toEqual({ line: 5 });
      expect((error as DxfError).message).toBe('The DXF file is damaged: invalid group code in line 5.');
    }
  });

  it('rejects a file without the ENTITIES section', () => {
    expect(errorKey(() => parseDxf('  0\nSECTION\n  2\nHEADER\n  0\nENDSEC\n  0\nEOF\n'))).toBe('error.noEntitiesSection');
  });

  it('reads bytes made in another realm, such as a frame or a test environment', () => {
    const bytes = new TextEncoder().encode(dxf({ entities: [entity('POINT', [10, 1], [20, 2])] }));
    // these are not instances of the ArrayBuffer and the Uint8Array of this realm
    const foreignBuffer = runInNewContext('new ArrayBuffer(size)', { size: bytes.length }) as ArrayBuffer;
    new Uint8Array(foreignBuffer).set(bytes);
    const foreignArray = runInNewContext('new Uint8Array(buffer)', { buffer: foreignBuffer }) as Uint8Array;
    expect(foreignBuffer instanceof ArrayBuffer).toBe(false);
    expect(parseDxf(foreignBuffer).shapes).toHaveLength(1);
    expect(parseDxf(foreignArray).shapes).toHaveLength(1);
  });

  it('rejects input of a wrong type', () => {
    expect(errorKey(() => parseDxf(42 as never))).toBe('error.unsupportedInput');
    expect(errorKey(() => parseDxf(null as never))).toBe('error.unsupportedInput');
  });

  it('warns when there is nothing to draw', () => {
    const drawing = parseDxf(dxf());
    expect(drawing.shapes).toEqual([]);
    expect(drawing.extent).toBeNull();
    expect(drawing.warnings.map((warning) => warning.key)).toEqual(['warning.noDrawableEntities']);
  });
});
