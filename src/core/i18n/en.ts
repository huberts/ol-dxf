/**
 * English messages. This catalogue is the reference one: its keys define `MessageKey`
 * and every other language file must provide exactly the same keys.
 */
export const en = {
  'error.unsupportedInput': 'Unsupported input: expected a string, an ArrayBuffer or a typed array.',
  'error.emptyInput': 'The file is empty.',
  'error.binaryDxf': 'Binary DXF files are not supported. Save the drawing as a text (ASCII) DXF and try again.',
  'error.dwgNotSupported': 'This is a DWG file. Save the drawing as a text (ASCII) DXF and try again.',
  'error.notDxf': 'This is not a DXF file.',
  'error.invalidGroupCode': 'The DXF file is damaged: invalid group code in line {line}.',
  'error.noEntitiesSection': 'The DXF file has no ENTITIES section, so there is nothing to draw.',
  'error.unknownProjection': 'Unknown coordinate reference system: {code}.',
  'warning.unsupportedEntity': 'Skipped unsupported objects of type {type} (count: {count}).',
  'warning.hatchPatternSimplified':
    'Pattern hatches that are too dense or have no pattern definition are drawn as a translucent fill (count: {count}).',
  'warning.blockNotFound': 'Block "{name}" is not defined in the file (skipped inserts: {count}).',
  'warning.blockNestingTooDeep': 'Blocks nested deeper than {depth} levels were skipped (count: {count}).',
  'warning.unknownCodePage': 'Unknown code page "{codePage}"; texts were decoded as {encoding}.',
  'warning.noDrawableEntities': 'The file contains no objects that can be drawn.',
} as const;
