import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto'
import { isIPv4, isIPv6 } from 'node:net'

/**
 * Trial design §3.1: lower-case Crockford base32 without the look-alikes `0`, `1`, `i`, `l`, `o` (and Crockford's `u`):
 * 30 symbols a visitor can read off a screen and type without asking which one it was.
 */
const ALPHABET = '23456789abcdefghjkmnpqrstvwxyz'
/** The slug token: `trial-<token>` and `<token>@<TRIAL_ACCOUNT_EMAIL_DOMAIN>` (30^6, about 7 × 10^8). */
const TOKEN_LENGTH = 6
/** Three groups of four, about 59 bits: meets the realm policy `length(8) and notUsername`. */
const PASSWORD_GROUPS = 3
const PASSWORD_GROUP_LENGTH = 4
/** The status poll's token (trial design §2.3): 256 bits. */
const STATUS_TOKEN_BYTES = 32
/** An IPv6 client is counted by its /64: one subscriber line usually holds a whole one. */
const IPV6_PREFIX_GROUPS = 4
const IPV6_GROUPS = 8
const IPV4_MAPPED = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i

const randomSymbols = (length: number): string =>
  Array.from({ length }, () => ALPHABET.charAt(randomInt(ALPHABET.length))).join('')

export const newSlugToken = (): string => randomSymbols(TOKEN_LENGTH)

export const newTrialPassword = (): string =>
  Array.from({ length: PASSWORD_GROUPS }, () => randomSymbols(PASSWORD_GROUP_LENGTH)).join('-')

/** base64url, 32 random bytes; the database keeps only `hashStatusToken` of it. */
export const newStatusToken = (): string => randomBytes(STATUS_TOKEN_BYTES).toString('base64url')

export const hashStatusToken = (token: string): Uint8Array<ArrayBuffer> =>
  Uint8Array.from(createHash('sha256').update(token, 'utf8').digest())

/** Constant time over the two 32-byte hashes (trial design §2.3); a missing token compares against nothing equal. */
export const statusTokenMatches = (token: string | undefined, expected: Uint8Array): boolean => {
  const actual = hashStatusToken(token ?? '')
  return actual.length === expected.length && timingSafeEqual(actual, expected) && token !== undefined
}

/** The eight 16-bit groups of an IPv6 address (no zone), as lower-case hex without leading zeros. */
const ipv6Groups = (address: string): string[] => {
  const [head = '', tail] = address.split('::')
  const part = (text: string): string[] =>
    text === ''
      ? []
      : text.split(':').flatMap((group) => {
          if (!isIPv4(group)) return [group]
          const [a = 0, b = 0, c = 0, d = 0] = group.split('.').map(Number)
          return [((a << 8) | b).toString(16), ((c << 8) | d).toString(16)]
        })
  const left = part(head)
  const right = tail === undefined ? [] : part(tail)
  const zeros = Array.from({ length: IPV6_GROUPS - left.length - right.length }, () => '0')
  return [...left, ...zeros, ...right].map((group) => parseInt(group, 16).toString(16))
}

/**
 * The client a cap counts (trial design §2.5): the IPv4 address (also when IPv4-mapped), or the /64 of an IPv6 one.
 * Anything else (no address behind a misconfigured proxy) is itself, so it still counts against one shared key.
 */
export const clientKeyOf = (ip: string): string => {
  const mapped = IPV4_MAPPED.exec(ip)
  if (mapped?.[1]) return mapped[1]
  const address = ip.split('%')[0] ?? ''
  if (isIPv6(address)) return `${ipv6Groups(address).slice(0, IPV6_PREFIX_GROUPS).join(':')}::/64`
  return ip
}

/** `HMAC-SHA256(TRIAL_CLIENT_HASH_KEY, client)`: what `TrialSignup.clientHash` stores instead of the address. */
export const clientHashOf = (key: Buffer, ip: string): Uint8Array<ArrayBuffer> =>
  Uint8Array.from(createHmac('sha256', key).update(clientKeyOf(ip), 'utf8').digest())
