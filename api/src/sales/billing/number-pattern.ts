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

/** The number as printed: `{N…}` is padded to its width and grows past it. */
export function formatNumber(pattern: string, year: number, n: number): string {
  return pattern
    .replace(YEAR_TOKEN, String(year))
    .replace(NUMBER_TOKEN, (token) => String(n).padStart(token.length - 2, '0'))
}
