import { randomBytes } from 'node:crypto'

/** Crockford's base32: no I, L, O or U, so a code reads back over the phone. Exactly 32 symbols: `& 31` has no bias. */
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
const RANDOM_LENGTH = 12
const SYMBOL_MASK = 31

/** VOU-3, passes design §2.5: an optional prefix, then 12 random characters (60 bits): `JARO20-7KQ4M2XP9T3H`. */
export function generateDiscountCode(prefix: string | undefined): string {
  const random = [...randomBytes(RANDOM_LENGTH)].map((byte) => ALPHABET.charAt(byte & SYMBOL_MASK)).join('')
  return prefix === undefined ? random : `${prefix}-${random}`
}
