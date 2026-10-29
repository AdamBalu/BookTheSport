import { createHmac } from 'node:crypto'

// TOTP (RFC 6238, HMAC-SHA1, 30 s step) for the seeded staff users of the dev realm. One implementation serves
// Playwright specs and the `npm run -s totp -- <user>` CLI used for curl password grants.

type TotpKeyEncoding = 'raw' | 'base32'

type TotpOptions = { now?: Date; encoding?: TotpKeyEncoding; digits?: number }

const STEP_SECONDS = 30
const DEFAULT_DIGITS = 6
const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'

// Seeded raw secret of a staff test user in keycloak/realm-export.json (a dev-only test value).
export const devTotpSecret = (username: string): string => `bts-dev-totp-${username}`

const base32ToBytes = (input: string): Buffer => {
  const clean = input.toUpperCase().replace(/[\s=]/g, '')
  let bits = 0
  let value = 0
  const bytes: number[] = []
  for (const char of clean) {
    const index = BASE32_ALPHABET.indexOf(char)
    if (index < 0) {
      throw new Error(`Invalid base32 character "${char}".`)
    }
    value = (value << 5) | index
    bits += 5
    if (bits >= 8) {
      bits -= 8
      bytes.push((value >>> bits) & 0xff)
    }
  }
  return Buffer.from(bytes)
}

// Keycloak uses the UTF-8 bytes of the stored secret value as the HMAC key ('raw'); authenticator apps and the
// OTP setup page show the base32 form of that key ('base32').
export const totpWith = (
  secret: string,
  { now = new Date(), encoding = 'raw', digits = DEFAULT_DIGITS }: TotpOptions = {},
): string => {
  const key = encoding === 'base32' ? base32ToBytes(secret) : Buffer.from(secret, 'utf8')
  const counter = Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(Math.floor(now.getTime() / 1000 / STEP_SECONDS)))
  const hmac = createHmac('sha1', key).update(counter).digest()
  const offset = (hmac[hmac.length - 1] ?? 0) & 0x0f
  const binary = hmac.readUInt32BE(offset) & 0x7fffffff
  return String(binary % 10 ** digits).padStart(digits, '0')
}

export const totp = (secret: string, now?: Date): string => totpWith(secret, { now })
