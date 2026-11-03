import { createHash, createHmac, randomBytes } from 'node:crypto'

/** Crockford's base32: no I, L, O or U, so a code reads back over the phone. */
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
const SYMBOL_BITS = 5
const SYMBOL_MASK = 31
const BYTE_BITS = 8
/** 10 random bytes are exactly 16 symbols: no bit is dropped, so the code has its full 80. */
const RANDOM_BYTES = 10
const LAST_LENGTH = 4
/** What we generate: 16 symbols. */
export const VOUCHER_CODE_LENGTH = (RANDOM_BYTES * BYTE_BITS) / SYMBOL_BITS

/** What a voucher's code is hashed from (passes design §2.4): upper case, spaces and dashes removed. */
const normalised = (code: string): string => code.toUpperCase().replace(/[\s-]/g, '')

/**
 * The column `GiftVoucher.codeHash` and staging's `code_hash`: the code itself is never at rest. HMAC-SHA-256 keyed with the
 * deployment's `VOUCHER_CODE_PEPPER` (review 2, finding 3), so a short imported code can't be reversed from the database
 * alone. Every hash written from now on is this one, native and imported.
 */
export const voucherCodeHash = (code: string, pepper: Buffer): string =>
  createHmac('sha256', pepper).update(normalised(code)).digest('hex')

/** What a code issued before the pepper was stored as: unsalted SHA-256. Read by a lookup, never written. */
export const plainVoucherCodeHash = (code: string): string =>
  createHash('sha256').update(normalised(code)).digest('hex')

/** The hashes a code is looked up by, in order: the keyed one, then the plain one an older native code still has. */
export const voucherCodeLookupHashes = (code: string, pepper: Buffer): readonly [string, string] => [
  voucherCodeHash(code, pepper),
  plainVoucherCodeHash(code),
]

/** VOU-3, passes design §2.4: 16 characters of Crockford base32, 80 bits. */
export function generateVoucherCode(): string {
  let code = ''
  let held = 0
  let heldBits = 0
  for (const byte of randomBytes(RANDOM_BYTES)) {
    held = (held << BYTE_BITS) | byte
    heldBits += BYTE_BITS
    while (heldBits >= SYMBOL_BITS) {
      heldBits -= SYMBOL_BITS
      code += ALPHABET.charAt((held >> heldBits) & SYMBOL_MASK)
    }
    held &= (1 << heldBits) - 1
  }
  return code
}

/** As the hash counts it: an old system's code may be shorter than ours, and its hash is weaker for it (review M3). */
export const voucherCodeLength = (code: string): number => normalised(code).length

/** As a voucher prints it, in groups of 4. */
export const printedVoucherCode = (code: string): string => code.replace(/(.{4})(?=.)/g, '$1 ')

/** The column `GiftVoucher.codeLast4`. */
export const voucherCodeLast4 = (code: string): string => normalised(code).slice(-LAST_LENGTH)
