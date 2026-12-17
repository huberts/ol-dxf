import type { MessageCatalogue } from './index.js';

/** Polish messages (the default language). */
export const pl: MessageCatalogue = {
  'error.unsupportedInput': 'Nieobsługiwane dane wejściowe: oczekiwano tekstu, ArrayBuffer albo tablicy bajtów.',
  'error.emptyInput': 'Plik jest pusty.',
  'error.binaryDxf': 'Binarne pliki DXF nie są obsługiwane. Zapisz rysunek jako tekstowy DXF (ASCII) i spróbuj ponownie.',
  'error.dwgNotSupported': 'To jest plik DWG. Zapisz rysunek jako tekstowy DXF (ASCII) i spróbuj ponownie.',
  'error.notDxf': 'To nie jest plik DXF.',
  'error.invalidGroupCode': 'Plik DXF jest uszkodzony: niepoprawny kod grupy w linii {line}.',
  'error.noEntitiesSection': 'Plik DXF nie zawiera sekcji ENTITIES, więc nie ma czego narysować.',
  'error.unknownProjection': 'Nieznany układ współrzędnych: {code}.',
  'warning.unsupportedEntity': 'Pominięto nieobsługiwane obiekty typu {type} (liczba: {count}).',
  'warning.hatchPatternSimplified':
    'Kreskowania o zbyt gęstym wzorze albo bez definicji wzoru są rysowane półprzezroczystym wypełnieniem (liczba: {count}).',
  'warning.blockNotFound': 'Blok „{name}” nie jest zdefiniowany w pliku (pominięte wstawienia: {count}).',
  'warning.blockNestingTooDeep': 'Pominięto bloki zagnieżdżone głębiej niż {depth} poziomów (liczba: {count}).',
  'warning.unknownCodePage': 'Nieznana strona kodowa „{codePage}”; teksty odczytano jako {encoding}.',
  'warning.noDrawableEntities': 'Plik nie zawiera obiektów, które można narysować.',
};
