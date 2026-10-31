/**
 * The cell guard and file shape every CSV of the api shares (benefit-cards design §5.7, §13.13): a file for Excel in
 * Czech, UTF-8 with a BOM, `;` between cells, CRLF between lines. Pure.
 */
const BOM = '﻿'
const SEPARATOR = ';'
const CRLF = '\r\n'

/** What a spreadsheet may run as a formula: its first character, also behind white space or a control character. */
const FORMULA_START = /^[\s\p{Cc}]*[=+\-@]|^[\t\r]/u
const NEEDS_QUOTES = /[;"\r\n]/

/**
 * A cell of entered text. A name can start a formula in Excel at the centre's own desk: such a cell gets a leading
 * apostrophe and quotes, and a separator, a quote or a line break is quoted.
 */
export function textCell(value: string): string {
  const formula = FORMULA_START.test(value)
  if (!formula && !NEEDS_QUOTES.test(value)) return value
  return `"${formula ? "'" : ''}${value.replace(/"/g, '""')}"`
}

/** The file's text from cells that are already guarded: the header is the first line. */
export const csvFile = (lines: readonly (readonly string[])[]): string =>
  `${BOM}${lines.map((cells) => cells.join(SEPARATOR)).join(CRLF)}${CRLF}`
