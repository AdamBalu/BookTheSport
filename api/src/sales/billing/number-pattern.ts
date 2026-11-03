export const YEAR_TOKEN = '{YYYY}'
const NUMBER_TOKEN = /\{N+\}/
const PATTERN_MAX = 32
/** Letters, digits and `- _ . /`, plus the two tokens. */
const SAFE_PATTERN = /^(?:[A-Za-z0-9\-_./]|\{N+\}|\{YYYY\})+$/

const countOf = (pattern: string, token: RegExp): number => pattern.split(token).length - 1

/** Payments design §2.10: one `{N…}`, at most one `{YYYY}`, at most 32 safe characters. */
export const isValidPattern = (pattern: string): boolean =>
  pattern.length <= PATTERN_MAX &&
  SAFE_PATTERN.test(pattern) &&
  countOf(pattern, NUMBER_TOKEN) === 1 &&
  countOf(pattern, /\{YYYY\}/) <= 1

/**
 * Two patterns that can print the same number: the width of `{N…}` stops mattering once a number outgrows it, so
 * `F-{NNN}` and `F-{NNNN}` both print `F-1000`.
 */
export const canCollide = (a: string, b: string): boolean =>
  a.replace(NUMBER_TOKEN, '{N}') === b.replace(NUMBER_TOKEN, '{N}')

/** A pattern's printed numbers, as a Postgres regular expression, and which of its groups hold the year and the number. */
export interface NumberMatcher {
  regex: string
  yearGroup: number | null
  numberGroup: number
  /** How many digits `{N…}` pads to. The regular expression doesn't count them: a printed number can outgrow it. */
  numberWidth: number
}

const REGEX_SPECIAL = /[.\-/]/g
const TOKEN_BRACES = 2
/** More digits than a series can ever print, read as no number of it. */
const NUMBER_DIGITS_MAX = 10

/** The inverse of `formatNumber`. `{N…}` grows past its width, so its digits aren't counted. Only for a pattern already valid. */
export function numberMatcher(pattern: string): NumberMatcher {
  const parts = pattern.split(/(\{N+\}|\{YYYY\})/)
  const tokens = parts.filter((part) => part.startsWith('{'))
  const yearAt = tokens.indexOf(YEAR_TOKEN)
  const numberAt = tokens.findIndex((token) => token !== YEAR_TOKEN)
  const regex = parts
    .map((part) => {
      if (part === YEAR_TOKEN) return '(\\d{4})'
      return part.startsWith('{') ? `(\\d{1,${String(NUMBER_DIGITS_MAX)}})` : part.replace(REGEX_SPECIAL, '\\$&')
    })
    .join('')
  return {
    regex: `^${regex}$`,
    yearGroup: yearAt < 0 ? null : yearAt + 1,
    numberGroup: numberAt + 1,
    numberWidth: (tokens[numberAt]?.length ?? 0) - TOKEN_BRACES,
  }
}

/** The number as printed: `{N…}` is padded to its width and grows past it. */
export function formatNumber(pattern: string, year: number, n: number): string {
  return pattern
    .replace(YEAR_TOKEN, String(year))
    .replace(NUMBER_TOKEN, (token) => String(n).padStart(token.length - 2, '0'))
}
