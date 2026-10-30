/**
 * CUS-1 (customers design §2.2): classifies a search query into the criteria of `app_customer_search`. Pure: imports
 * nothing (depcruise `customer-search-query-pure`), so `CustomerSearchService` normalises the phone and e-mail candidates.
 */

export const SEARCH_QUERY_MIN = 2
export const SEARCH_QUERY_MAX = 100
const SEARCH_TOKENS_MAX = 4

/** The booking `qrToken` shape: 32 random bytes, base64url. */
const QR_TOKEN = /^[A-Za-z0-9_-]{43}$/
/** A token of digits and the characters people type into phone numbers. */
const DIGIT_TOKEN = /^[0-9+\-/().]+$/
const MIN_DIGITS = 3
/** A name token this long or longer matches anywhere in the folded "first last"; two characters match a name start. */
const NAME_TOKEN_MIN = 3
const PREFIX_TOKEN_LENGTH = 2

interface SearchTerms {
  kind: 'terms'
  /** As typed: the function folds them, then escapes the LIKE wildcards. */
  names: string[]
  /** Two-character tokens, as typed. */
  prefixes: string[]
  /** Digits only, one fragment per digit token. */
  digits: string[]
  /** The whole query when every token is a digit token: the service tries it as one phone number. */
  phoneText: string | null
  /** The first token with an `@`, as typed: the service normalises it for the exact and the fragment match. */
  emailText: string | null
  /** Customer numbers: the query as typed, plus its digits as typed and without leading zeros for a digit query. */
  numbers: string[]
}

export type SearchQuery =
  | { kind: 'invalid' }
  /** Every token was dropped (single characters): nothing to search for, so the function is never called. */
  | { kind: 'empty' }
  | { kind: 'qr'; token: string }
  | SearchTerms

const digitsOf = (token: string): string => token.replace(/\D/g, '')

export function parseSearchQuery(raw: string): SearchQuery {
  const query = raw.trim().replace(/\s+/g, ' ')
  if (query.length < SEARCH_QUERY_MIN || query.length > SEARCH_QUERY_MAX) return { kind: 'invalid' }
  const tokens = query.split(' ')
  if (tokens.length > SEARCH_TOKENS_MAX) return { kind: 'invalid' }
  if (tokens.length === 1 && QR_TOKEN.test(query)) return { kind: 'qr', token: query }

  const terms: SearchTerms = {
    kind: 'terms',
    names: [],
    prefixes: [],
    digits: [],
    phoneText: null,
    emailText: null,
    numbers: [query],
  }
  let allDigits = true
  for (const token of tokens) {
    if (DIGIT_TOKEN.test(token)) {
      const digits = digitsOf(token)
      if (digits.length >= MIN_DIGITS) terms.digits.push(digits)
      continue
    }
    allDigits = false
    if (token.includes('@')) {
      terms.emailText ??= token
    } else if (token.length >= NAME_TOKEN_MIN) {
      terms.names.push(token)
    } else if (token.length === PREFIX_TOKEN_LENGTH) {
      terms.prefixes.push(token)
    }
  }
  if (terms.names.length + terms.prefixes.length + terms.digits.length === 0 && terms.emailText === null) {
    return { kind: 'empty' }
  }
  if (allDigits) {
    terms.phoneText = query
    const digits = tokens.map(digitsOf).join('')
    const withoutZeros = digits.replace(/^0+/, '')
    terms.numbers.push(...new Set([digits, withoutZeros].filter((number) => number !== '' && number !== query)))
  }
  return terms
}
