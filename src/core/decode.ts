import { DxfError } from './errors.js';
import { createMessage } from './i18n/index.js';
import type { DxfMessage } from './i18n/index.js';
import type { DxfInput } from './types.js';

/** First DXF version (AutoCAD 2007) that is always written in UTF-8, whatever the code page of the drawing. */
const FIRST_UTF8_VERSION = 1021;

/** Encoding of a file that names no usable code page and is not valid UTF-8. */
const FALLBACK_ENCODING = 'windows-1250';

/** The header is close to the start of the file; this much is enough to find the version and the code page. */
const HEADER_PROBE_BYTES = 256 * 1024;

const BINARY_DXF_SENTINEL = 'AutoCAD Binary DXF';

const EAST_ASIAN_CODE_PAGES: Record<string, string> = {
  '932': 'shift_jis',
  '936': 'gbk',
  '949': 'euc-kr',
  '950': 'big5',
};

export interface DecodedDxf {
  text: string;
  warnings: DxfMessage[];
}

/**
 * Whether the value is an `ArrayBuffer`, also one of another realm (a frame, a worker, a test environment), which
 * is not an instance of the `ArrayBuffer` of this one.
 */
function isArrayBuffer(input: unknown): input is ArrayBuffer {
  return input instanceof ArrayBuffer || Object.prototype.toString.call(input) === '[object ArrayBuffer]';
}

function toBytes(input: ArrayBuffer | ArrayBufferView): Uint8Array {
  return ArrayBuffer.isView(input) ? new Uint8Array(input.buffer, input.byteOffset, input.byteLength) : new Uint8Array(input);
}

/** Value of a header variable in the raw text of the header: `$NAME`, a group code line and the value line. */
function headerValue(header: string, name: string, code: number): string | undefined {
  const pattern = new RegExp(`\\${name}[ \\t]*\\r?\\n[ \\t]*${code}[ \\t]*\\r?\\n([^\\r\\n]*)`);
  return pattern.exec(header)?.[1].trim();
}

/** `TextDecoder` label for a DXF code page name (`ANSI_1250` → `windows-1250`); undefined when unknown. */
export function codePageEncoding(codePage: string | undefined): string | undefined {
  const number = /^ANSI_(\d+)$/i.exec(codePage ?? '')?.[1];
  if (!number) return undefined;
  if (number === '874' || /^125[0-8]$/.test(number)) return `windows-${number}`;
  return EAST_ASIAN_CODE_PAGES[number];
}

function isUtf8(bytes: Uint8Array): boolean {
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return true;
  } catch {
    return false;
  }
}

function assertSupportedFormat(start: string, locale: string | undefined): void {
  if (start.startsWith(BINARY_DXF_SENTINEL)) throw new DxfError('error.binaryDxf', {}, locale);
  // a DWG file starts with its version tag (e.g. "AC1018"), a DXF file with a group code
  if (/^AC1\.?\d/.test(start)) throw new DxfError('error.dwgNotSupported', {}, locale);
}

/**
 * Text of a DXF file. Bytes are decoded the way the file was written: UTF-8 since AC1021 (AutoCAD 2007),
 * earlier with the code page of the drawing (`$DWGCODEPAGE`, e.g. `ANSI_1250`). Without a usable code page
 * the file is read as UTF-8 if it is valid UTF-8, and as Windows-1250 otherwise.
 */
export function decodeDxf(input: DxfInput, encoding?: string, locale?: string): DecodedDxf {
  if (typeof input === 'string') {
    assertSupportedFormat(input.slice(0, 32), locale);
    return { text: input, warnings: [] };
  }
  if (!isArrayBuffer(input) && !ArrayBuffer.isView(input)) {
    throw new DxfError('error.unsupportedInput', {}, locale);
  }
  const bytes = toBytes(input);
  // the header is plain ASCII, so any single-byte encoding reads it correctly
  const probe = new TextDecoder('windows-1252').decode(bytes.subarray(0, HEADER_PROBE_BYTES));
  assertSupportedFormat(probe.slice(0, 32), locale);
  if (encoding) return { text: new TextDecoder(encoding).decode(bytes), warnings: [] };

  const headerEnd = probe.indexOf('ENDSEC');
  const header = headerEnd > 0 ? probe.slice(0, headerEnd) : probe;
  const version = Number.parseInt(headerValue(header, '$ACADVER', 1)?.replace(/^AC/i, '') ?? '', 10);
  if (version >= FIRST_UTF8_VERSION) return { text: new TextDecoder('utf-8').decode(bytes), warnings: [] };

  const codePage = headerValue(header, '$DWGCODEPAGE', 3);
  const warnings: DxfMessage[] = [];
  let label = codePageEncoding(codePage);
  let decoder: TextDecoder | undefined;
  if (label) {
    try {
      decoder = new TextDecoder(label);
    } catch {
      // the runtime has no data for this encoding (e.g. Node.js built with a reduced ICU)
    }
  }
  if (!decoder) {
    label = isUtf8(bytes) ? 'utf-8' : FALLBACK_ENCODING;
    decoder = new TextDecoder(label);
    if (codePage && label !== 'utf-8') {
      warnings.push(createMessage('warning.unknownCodePage', { codePage, encoding: label }, locale));
    }
  }
  return { text: decoder.decode(bytes), warnings };
}
