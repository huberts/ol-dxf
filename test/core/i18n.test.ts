import { afterEach, describe, expect, it } from 'vitest';

import { DxfError, getLocale, getLocales, parseDxf, registerLocale, setLocale, translate } from 'ol-dxf';
import { en } from '../../src/core/i18n/en.js';
import { pl } from '../../src/core/i18n/pl.js';

afterEach(() => setLocale('pl'));

describe('translations', () => {
  it('uses Polish by default', () => {
    expect(getLocale()).toBe('pl');
    expect(translate('error.emptyInput')).toBe('Plik jest pusty.');
  });

  it('switches the language', () => {
    setLocale('en');
    expect(translate('error.emptyInput')).toBe('The file is empty.');
  });

  it('accepts a language for a single message', () => {
    expect(translate('error.emptyInput', {}, 'en')).toBe('The file is empty.');
    expect(getLocale()).toBe('pl');
  });

  it('fills in parameters', () => {
    expect(translate('error.invalidGroupCode', { line: 7 }, 'en')).toBe(
      'The DXF file is damaged: invalid group code in line 7.',
    );
  });

  it('treats regional variants as their language', () => {
    setLocale('en-GB');
    expect(translate('error.notDxf')).toBe('This is not a DXF file.');
  });

  it('falls back to English for unknown languages and to the key for unknown keys', () => {
    expect(translate('error.notDxf', {}, 'de')).toBe('This is not a DXF file.');
    expect(translate('no.such.key')).toBe('no.such.key');
  });

  it('lets applications add languages and their own keys', () => {
    registerLocale('de', { 'error.notDxf': 'Das ist keine DXF-Datei.', 'app.title': 'Karte' });
    expect(getLocales()).toContain('de');
    expect(translate('error.notDxf', {}, 'de')).toBe('Das ist keine DXF-Datei.');
    expect(translate('app.title', {}, 'de')).toBe('Karte');
    // keys that the new language does not have yet come from English
    expect(translate('error.emptyInput', {}, 'de')).toBe('The file is empty.');
  });

  it('has the same keys and placeholders in every language file', () => {
    const placeholders = (text: string) => (text.match(/\{\w+}/g) ?? []).sort();
    expect(Object.keys(pl).sort()).toEqual(Object.keys(en).sort());
    for (const key of Object.keys(en) as (keyof typeof en)[]) {
      expect(placeholders(pl[key]), key).toEqual(placeholders(en[key]));
    }
  });
});

describe('DxfError', () => {
  it('carries a translated message together with its key and parameters', () => {
    const error = new DxfError('error.invalidGroupCode', { line: 3 });
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('DxfError');
    expect(error.message).toBe('Plik DXF jest uszkodzony: niepoprawny kod grupy w linii 3.');
    expect(error.key).toBe('error.invalidGroupCode');
    expect(translate(error.key, error.params, 'en')).toContain('line 3');
  });

  it('is thrown in the language of the call', () => {
    expect(() => parseDxf('', { locale: 'en' })).toThrowError('The file is empty.');
    expect(() => parseDxf('')).toThrowError('Plik jest pusty.');
    setLocale('en');
    expect(() => parseDxf('')).toThrowError('The file is empty.');
  });
});
