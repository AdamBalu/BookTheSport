import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

import { FontPair } from 'src/api/model'
import { woff2CodePoints } from 'src/test/woff2'

import { CZECH_SLOVAK_LETTERS, FONT_PAIRS } from './fontPairs'

const require = createRequire(import.meta.url)

type Face = { file: string; ranges: (readonly [number, number])[] }

const familyOf = (stack: string) => /^'([^']+) Variable'/.exec(stack)?.[1] ?? stack

const facesOf = (family: string): Face[] => {
  const css = require.resolve(`@fontsource-variable/${family.toLowerCase().replaceAll(' ', '-')}/index.css`)
  return [...readFileSync(css, 'utf8').matchAll(/@font-face\s*{([^}]*)}/g)].map(([, block = '']) => {
    const file = /url\(\.\/([^)]+\.woff2)\)/.exec(block)?.[1] ?? ''
    const ranges = (/unicode-range:\s*([^;]+);/.exec(block)?.[1] ?? '').split(',').map((range) => {
      const [from = '', to = from] = range.trim().replace('U+', '').split('-')
      return [Number.parseInt(from, 16), Number.parseInt(to, 16)] as const
    })
    return { file: join(dirname(css), file), ranges }
  })
}

const missingLetters = (family: string) => {
  const faces = facesOf(family).map((face) => ({ ...face, covers: woff2CodePoints(face.file) }))
  return Array.from(`${CZECH_SLOVAK_LETTERS}${CZECH_SLOVAK_LETTERS.toUpperCase()}`).filter((letter) => {
    const codePoint = letter.codePointAt(0) ?? 0
    const face = faces.find(({ ranges }) => ranges.some(([from, to]) => codePoint >= from && codePoint <= to))
    return !face?.covers(codePoint)
  })
}

describe('FONT_PAIRS', () => {
  it.each(Object.values(FontPair))(
    '%s covers every Czech and Slovak letter in the subset the browser loads',
    (pair) => {
      const { heading, body } = FONT_PAIRS[pair]

      expect(missingLetters(familyOf(heading))).toEqual([])
      expect(missingLetters(familyOf(body))).toEqual([])
    },
  )
})
