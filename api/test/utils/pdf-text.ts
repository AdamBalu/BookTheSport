import { inflateSync } from 'node:zlib'

const NBSP = String.fromCodePoint(0xa0)

/**
 * The text of a PDF as pdfkit writes it, so a spec can assert what really prints, diacritics included: two-byte glyph
 * codes in `TJ` arrays, read back through each embedded font's `ToUnicode` map. Runs are joined; each text object is a
 * line. Not a general PDF reader.
 */
export function pdfText(pdf: Buffer): string {
  const source = pdf.toString('latin1')
  const objects = new Map<string, string>()
  for (const match of source.matchAll(/(\d+) 0 obj\r?\n([\s\S]*?)endobj/g)) objects.set(match[1] ?? '', match[2] ?? '')

  const streamOf = (body: string): string => {
    const start = body.indexOf('stream\n') + 'stream\n'.length
    const raw = Buffer.from(body.slice(start, body.lastIndexOf('\nendstream')), 'latin1')
    return (body.includes('/FlateDecode') ? inflateSync(raw) : raw).toString('latin1')
  }
  const unicodeOf = (fontObject: string): Map<string, string> => {
    const font = objects.get(fontObject) ?? ''
    const toUnicode = /\/ToUnicode (\d+) 0 R/.exec(font)?.[1] ?? ''
    const cmap = streamOf(objects.get(toUnicode) ?? '')
    const map = new Map<string, string>()
    for (const [, first = '', list = ''] of cmap.matchAll(/<([0-9a-fA-F]+)> <[0-9a-fA-F]+> \[([^\]]*)\]/g)) {
      const codes = [...list.matchAll(/<([0-9a-fA-F]+)>/g)].map(([, code = '']) => code)
      codes.forEach((code, offset) => {
        const key = (parseInt(first, 16) + offset).toString(16).padStart(4, '0')
        map.set(key, String.fromCodePoint(...(code.match(/.{4}/g) ?? []).map((unit) => parseInt(unit, 16))))
      })
    }
    return map
  }

  const lines: string[] = []
  for (const [, body] of objects) {
    if (!/\/Type \/Page\b/.test(body)) continue
    const fonts = new Map<string, Map<string, string>>()
    const resources = /\/Resources (\d+) 0 R/.exec(body)?.[1]
    const holder = resources === undefined ? body : (objects.get(resources) ?? '')
    const fontBlock = /\/Font <<([\s\S]*?)>>/.exec(holder)?.[1] ?? ''
    for (const [, name = '', object = ''] of fontBlock.matchAll(/\/(F\d+) (\d+) 0 R/g)) {
      fonts.set(name, unicodeOf(object))
    }
    const contents = /\/Contents (\d+) 0 R/.exec(body)?.[1] ?? ''
    let current = new Map<string, string>()
    let line = ''
    const operators = /\/(F\d+) [\d.]+ Tf|\[((?:<[0-9a-fA-F]*>|[^\]])*)\] TJ|ET/g
    for (const { 0: operator, 1: font, 2: runs } of streamOf(objects.get(contents) ?? '').matchAll(operators)) {
      if (font !== undefined) current = fonts.get(font) ?? new Map<string, string>()
      else if (runs !== undefined) {
        for (const [, hex = ''] of runs.matchAll(/<([0-9a-fA-F]*)>/g)) {
          for (const code of hex.match(/.{4}/g) ?? []) line += current.get(code.toLowerCase()) ?? ''
        }
      } else if (operator === 'ET') {
        lines.push(line)
        line = ''
      }
    }
  }
  return lines
    .filter((text) => text.length > 0)
    .join('\n')

    .replaceAll(NBSP, ' ')
}

/** How many pages the PDF has. */
export const pdfPages = (pdf: Buffer): number => pdf.toString('latin1').match(/\/Type \/Page\b/g)?.length ?? 0
