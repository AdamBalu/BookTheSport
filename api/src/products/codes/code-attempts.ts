import { createHash } from 'node:crypto'

const MINUTE_MS = 60_000

/** Passes design §2.6: 10 failures from one profile, or 30 from one address, in 5 minutes block for 15. */
export const PROFILE_FAILURES = 10
export const ADDRESS_FAILURES = 30
const WINDOW_MS = 5 * MINUTE_MS
const BLOCK_MS = 15 * MINUTE_MS

/** How far back a failure can still matter: the start of a window whose last failure still blocks. */
export const LOOKBACK_MS = WINDOW_MS + BLOCK_MS

/**
 * Who tried a code. Staff at the desk count per staff account, never by address: 30 wrong codes from the Wi-Fi the
 * reception shares with its customers must not lock the desk out, and the desk's must not lock them out.
 */
export interface CodeActor {
  customerProfileId: string | null
  ip: string
  staffId?: string
}

/** sha256 of centre and address, or of the staff account at the desk: the row never holds an address. */
export const ipHashOf = (centreId: string, { ip, staffId }: Pick<CodeActor, 'ip' | 'staffId'>): string =>
  createHash('sha256')
    .update(`${centreId}:${staffId === undefined ? ip : `staff:${staffId}`}`)
    .digest('hex')

/**
 * Whether these failures (oldest first) block now: `limit` of them within the window, and the block of 15 minutes from
 * the last of those still running. A blocked attempt writes no row, so a block ends on its own.
 */
export function isBlocked(failures: readonly Date[], limit: number, now: Date): boolean {
  return failures.some((last, i) => {
    const first = failures[i - limit + 1]
    return (
      first !== undefined && last.getTime() - first.getTime() <= WINDOW_MS && now.getTime() < last.getTime() + BLOCK_MS
    )
  })
}
