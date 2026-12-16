/**
 * Special characters shared by TEXT and MTEXT: `%%` codes (diameter, degree, plus-minus, a character by its
 * decimal code) and `\U+XXXX` Unicode escapes. Underline and overline switches are dropped.
 */
export function decodeSpecialCharacters(value: string): string {
  if (!value.includes('%%') && !value.includes('\\U+')) return value;
  return value
    .replace(/\\U\+([0-9A-Fa-f]{4})/g, (_, code: string) => String.fromCharCode(Number.parseInt(code, 16)))
    .replace(/%%(\d{3})/g, (_, code: string) => String.fromCharCode(Number.parseInt(code, 10)))
    .replace(/%%[cC]/g, 'Ø')
    .replace(/%%[dD]/g, '°')
    .replace(/%%[pP]/g, '±')
    .replace(/%%[uUoOkK]/g, '')
    .replace(/%%%/g, '%');
}

const MTEXT_CODES =
  /\\(?:([\\{}])|(P)|(~)|S([^^/#;]*)[\^/#]([^;]*);|[ACcFfHQTWp][^;]*;|[LlOoKkNX])|\^([IJM ])|[{}]/g;

/**
 * Content of an MTEXT without inline formatting (font, height, colour, underline...): `\P` is a line break,
 * `\~` a space, a stacked fraction `\Sa^b;` becomes `a/b`, and the braces of formatting groups disappear.
 * Everything is read in one pass from the left, so that escaped characters (`\\`, `\{`, `\}`) stay literal.
 */
export function plainMText(value: string): string {
  return value.replace(
    MTEXT_CODES,
    (
      _match: string,
      literal: string | undefined,
      lineBreak: string | undefined,
      space: string | undefined,
      numerator: string | undefined,
      denominator: string | undefined,
      caret: string | undefined,
    ) => {
      if (literal !== undefined) return literal;
      if (lineBreak !== undefined) return '\n';
      if (space !== undefined) return ' ';
      if (numerator !== undefined) {
        // with one part missing it is a superscript or a subscript, not a fraction
        return numerator && denominator ? `${numerator}/${denominator}` : `${numerator}${denominator ?? ''}`;
      }
      if (caret !== undefined) return caret === 'J' ? '\n' : caret === 'M' ? '' : caret === 'I' ? ' ' : '^';
      return '';
    },
  );
}
