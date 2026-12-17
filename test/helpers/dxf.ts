import { readFileSync } from 'node:fs';

/** A group: code and value. */
export type Group = [number, string | number];

function lines(groups: Group[]): string {
  return groups.map(([code, value]) => `${String(code).padStart(3)}\n${value}\n`).join('');
}

function section(name: string, groups: Group[]): Group[] {
  return [[0, 'SECTION'], [2, name], ...groups, [0, 'ENDSEC']];
}

function table(name: string, records: Group[][]): Group[] {
  return [[0, 'TABLE'], [2, name], ...records.flat(), [0, 'ENDTAB']];
}

export interface DxfParts {
  header?: Group[];
  layers?: Group[][];
  lineTypes?: Group[][];
  /** Records of the BLOCK_RECORD table, which give blocks their handles: `entity('BLOCK_RECORD', [5, '1F'], [2, '_Oblique'])`. */
  blockRecords?: Group[][];
  dimStyles?: Group[][];
  blocks?: Record<string, Group[][]>;
  entities?: Group[][];
  /** Records of the OBJECTS section, e.g. MLEADERSTYLE. */
  objects?: Group[][];
}

/** A record: `entity('LINE', [8, 'A'], [10, 0], ...)`. */
export function entity(type: string, ...groups: Group[]): Group[] {
  return [[0, type], ...groups];
}

export function layer(name: string, ...groups: Group[]): Group[] {
  return entity('LAYER', [2, name], ...groups);
}

export function lineType(name: string, elements: number[]): Group[] {
  return entity('LTYPE', [2, name], [73, elements.length], ...elements.map((element): Group => [49, element]));
}

/** Text of a small DXF file with the given tables, blocks and entities. */
export function dxf(parts: DxfParts = {}): string {
  const tables = [
    ...(parts.lineTypes ? table('LTYPE', parts.lineTypes) : []),
    ...(parts.layers ? table('LAYER', parts.layers) : []),
    ...(parts.blockRecords ? table('BLOCK_RECORD', parts.blockRecords) : []),
    ...(parts.dimStyles ? table('DIMSTYLE', parts.dimStyles) : []),
  ];
  const blocks = Object.entries(parts.blocks ?? {}).flatMap(([name, records]): Group[] => [
    [0, 'BLOCK'],
    [2, name],
    [10, 0],
    [20, 0],
    ...records.flat(),
    [0, 'ENDBLK'],
  ]);
  return lines([
    ...section('HEADER', parts.header ?? [[9, '$ACADVER'], [1, 'AC1018']]),
    ...(tables.length ? section('TABLES', tables) : []),
    ...(blocks.length ? section('BLOCKS', blocks) : []),
    ...section('ENTITIES', (parts.entities ?? []).flat()),
    ...(parts.objects ? section('OBJECTS', parts.objects.flat()) : []),
    [0, 'EOF'],
  ]);
}

export function fixture(name: string): Uint8Array {
  return new Uint8Array(readFileSync(new URL(`../fixtures/${name}`, import.meta.url)));
}

/**
 * Rounds coordinates, so that results of trigonometry can be compared with exact values. A tiny negative
 * number rounds to `-0`, which `toEqual()` tells apart from `0`, so zero is always returned as `0`.
 */
export function rounded(points: number[][], digits = 6): number[][] {
  const factor = 10 ** digits;
  const round = (value: number): number => {
    const result = Math.round(value * factor) / factor;
    return result === 0 ? 0 : result;
  };
  return points.map((point) => point.map(round));
}
