import { createHash, randomBytes } from 'node:crypto'

const KIOSK_TOKEN_BYTES = 32

/** The sha256 of a kiosk token, in hex: all the database ever holds of it (the `checkin_kiosk_token_hash` CHECK). */
export const hashKioskToken = (token: string): string => createHash('sha256').update(token).digest('hex')

/** Check-in design §2.7: 32 random bytes, base64url (43 characters), shown once; only the hash is stored. */
export function createKioskToken(): { token: string; hash: string } {
  const token = randomBytes(KIOSK_TOKEN_BYTES).toString('base64url')
  return { token, hash: hashKioskToken(token) }
}
