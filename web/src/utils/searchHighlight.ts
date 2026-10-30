export type HighlightSegment = { text: string; hit: boolean }

const MIN_TOKEN = 2
const MIN_INNER_TOKEN = 3
const NAME_TOKEN = /^[\p{L}'’-]+$/u

const foldChar = (char: string) => char.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase()

// Per-character fold, so every folded index maps back to the character it came from; agrees with the api's
// lower(unaccent()) for Czech and Slovak.
const foldWithOrigins = (text: string) => {
  let folded = ''
  const origins: number[] = []
  let index = 0
  for (const char of text) {
    const part = foldChar(char)
    folded += part
    origins.push(...new Array<number>(part.length).fill(index))
    index += char.length
  }
  origins.push(index)
  return { folded, origins }
}

const isWordStart = (folded: string, at: number) => at === 0 || !/\p{L}/u.test(folded.charAt(at - 1))

const tokenRange = (folded: string, token: string) => {
  let at = folded.indexOf(token)
  while (at !== -1) {
    if (token.length >= MIN_INNER_TOKEN || isWordStart(folded, at)) return [at, at + token.length] as const
    at = folded.indexOf(token, at + 1)
  }
  return null
}

// The parts of a name the query's name tokens matched, the way the search matches them: a token of 3+ characters
// anywhere, a 2-character token at a word start, case and diacritics ignored.
export const searchHighlight = (text: string, query: string): HighlightSegment[] => {
  const { folded, origins } = foldWithOrigins(text)
  const tokens = foldWithOrigins(query)
    .folded.split(/\s+/)
    .filter((token) => token.length >= MIN_TOKEN && NAME_TOKEN.test(token))
  const ranges = tokens
    .map((token) => tokenRange(folded, token))
    .filter((range) => range !== null)
    .map(([from, to]) => [origins[from] ?? 0, origins[to] ?? text.length] as const)
    .sort((a, b) => a[0] - b[0])
  const segments: HighlightSegment[] = []
  let cursor = 0
  for (const [from, to] of ranges) {
    if (to <= cursor) continue
    const start = Math.max(from, cursor)
    if (start > cursor) segments.push({ text: text.slice(cursor, start), hit: false })
    segments.push({ text: text.slice(start, to), hit: true })
    cursor = to
  }
  if (cursor < text.length) segments.push({ text: text.slice(cursor), hit: false })
  return segments
}
