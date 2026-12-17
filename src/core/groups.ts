import { DxfError } from './errors.js';

/**
 * A DXF file is a sequence of groups: a line with an integer group code followed by a line with a value.
 * Groups are kept in two parallel arrays, which is much lighter than an object per group for large drawings.
 */
export interface Groups {
  codes: number[];
  values: string[];
}

/** Group codes whose values are text content, where leading and trailing spaces are significant. */
const TEXT_CONTENT_CODES = new Set([1, 3]);

const GROUP_CODE_PATTERN = /^\s*-?\d+\s*$/;

/** Splits the text of a file into groups; throws when the text does not have the structure of a DXF file. */
export function readGroups(source: string, locale?: string): Groups {
  let text = source.charCodeAt(0) === 0xfeff ? source.slice(1) : source;
  // classic Mac OS line endings
  if (!text.includes('\n') && text.includes('\r')) text = text.replace(/\r/g, '\n');
  if (!text.trim()) throw new DxfError('error.emptyInput', {}, locale);

  const codes: number[] = [];
  const values: string[] = [];
  const length = text.length;
  let position = 0;
  let lineNumber = 0;

  const nextLine = (): string | undefined => {
    if (position >= length) return undefined;
    let end = text.indexOf('\n', position);
    if (end < 0) end = length;
    const hasCarriageReturn = end > position && text.charCodeAt(end - 1) === 13;
    const line = text.slice(position, hasCarriageReturn ? end - 1 : end);
    position = end + 1;
    lineNumber++;
    return line;
  };

  for (;;) {
    const codeLine = nextLine();
    if (codeLine === undefined) break;
    const value = nextLine();
    if (value === undefined) {
      // a blank line at the end of the file is not a group
      if (codeLine.trim() === '') break;
      throw new DxfError(codes.length ? 'error.invalidGroupCode' : 'error.notDxf', { line: lineNumber }, locale);
    }
    if (!GROUP_CODE_PATTERN.test(codeLine)) {
      // blank lines at the end of the file
      if (codeLine.trim() === '' && value.trim() === '' && text.slice(position).trim() === '') break;
      throw new DxfError(codes.length ? 'error.invalidGroupCode' : 'error.notDxf', { line: lineNumber - 1 }, locale);
    }
    const code = Number.parseInt(codeLine, 10);
    const trimmed = value.trim();
    codes.push(code);
    values.push(TEXT_CONTENT_CODES.has(code) ? value : trimmed);
    if (code === 0 && trimmed === 'EOF') break;
  }
  return { codes, values };
}

/**
 * One record of a file: a table entry, a block boundary or an entity. It starts with group 0 (the type)
 * and owns the groups up to the next group 0.
 */
export class DxfRecord {
  constructor(
    private readonly groups: Groups,
    readonly type: string,
    /** Index of the first group after the type. */
    readonly start: number,
    /** Index after the last group. */
    readonly end: number,
  ) {}

  /** Index of the first group with the code, or -1. */
  indexOf(code: number, from: number = this.start): number {
    const { codes } = this.groups;
    for (let i = from; i < this.end; i++) if (codes[i] === code) return i;
    return -1;
  }

  has(code: number): boolean {
    return this.indexOf(code) >= 0;
  }

  /** Text of the first group with the code. */
  text(code: number): string | undefined {
    const index = this.indexOf(code);
    return index < 0 ? undefined : this.groups.values[index];
  }

  /** Number in the first group with the code; `fallback` when the group is missing or not a number. */
  number(code: number, fallback = 0): number {
    const index = this.indexOf(code);
    if (index < 0) return fallback;
    const value = Number.parseFloat(this.groups.values[index]);
    return Number.isFinite(value) ? value : fallback;
  }

  /** Numbers of all groups with the code, in file order. */
  numbers(code: number): number[] {
    const { codes, values } = this.groups;
    const result: number[] = [];
    for (let i = this.start; i < this.end; i++) if (codes[i] === code) result.push(Number.parseFloat(values[i]));
    return result;
  }

  /** Texts of all groups with the code, in file order. */
  texts(code: number): string[] {
    const { codes, values } = this.groups;
    const result: string[] = [];
    for (let i = this.start; i < this.end; i++) if (codes[i] === code) result.push(values[i]);
    return result;
  }

  codeAt(index: number): number | undefined {
    return index >= this.start && index < this.end ? this.groups.codes[index] : undefined;
  }

  valueAt(index: number): string {
    return this.groups.values[index];
  }
}

export interface DxfSections {
  /** Header variables: name (with `$`) → text of its first value group. */
  header: Map<string, string>;
  tables: DxfRecord[];
  blocks: DxfRecord[];
  /** Undefined when the file has no ENTITIES section. */
  entities: DxfRecord[] | undefined;
  /** Non-graphical objects, of which the converter reads the styles of multileaders. */
  objects: DxfRecord[];
}

function readRecords(groups: Groups, from: number, to: number): DxfRecord[] {
  const { codes, values } = groups;
  const records: DxfRecord[] = [];
  let start = -1;
  for (let i = from; i <= to; i++) {
    if (i < to && codes[i] !== 0) continue;
    if (start >= 0) records.push(new DxfRecord(groups, values[start], start + 1, i));
    start = i;
  }
  return records;
}

function readHeader(groups: Groups, from: number, to: number): Map<string, string> {
  const { codes, values } = groups;
  const header = new Map<string, string>();
  for (let i = from; i + 1 < to; i++) {
    if (codes[i] === 9 && codes[i + 1] !== 9) header.set(values[i], values[i + 1]);
  }
  return header;
}

/** Splits groups into the sections the converter needs; other sections (CLASSES, THUMBNAILIMAGE...) are skipped. */
export function readSections(groups: Groups): DxfSections {
  const { codes, values } = groups;
  const sections: DxfSections = { header: new Map(), tables: [], blocks: [], entities: undefined, objects: [] };
  const count = codes.length;
  for (let i = 0; i + 1 < count; i++) {
    if (codes[i] !== 0 || values[i] !== 'SECTION' || codes[i + 1] !== 2) continue;
    const name = values[i + 1].toUpperCase();
    const start = i + 2;
    let end = start;
    while (end < count && !(codes[end] === 0 && (values[end] === 'ENDSEC' || values[end] === 'EOF'))) end++;
    if (name === 'HEADER') sections.header = readHeader(groups, start, end);
    else if (name === 'TABLES') sections.tables = readRecords(groups, start, end);
    else if (name === 'BLOCKS') sections.blocks = readRecords(groups, start, end);
    else if (name === 'ENTITIES') sections.entities = readRecords(groups, start, end);
    else if (name === 'OBJECTS') sections.objects = readRecords(groups, start, end);
    i = end;
  }
  return sections;
}
