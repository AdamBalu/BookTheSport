import { apiErrorCode, apiErrorDetails, apiErrorStatus } from 'src/utils/apiError'

import type { SelfCheckInResultDto } from 'src/api/model'

const BAD_REQUEST = 400
const UNAUTHORIZED = 401
const NOT_FOUND = 404

// What the tablet shows after a scan (G-K18, G-K19); `unpaired` is G-K16, which is not a result.
export type KioskResultOutcome =
  | { kind: 'done'; result: SelfCheckInResultDto }
  | { kind: 'desk' | 'ended' | 'unknown' | 'failed' | 'off' }
  | { kind: 'tooEarly'; opensAt: string }

const refusalOf = (error: unknown): KioskResultOutcome => {
  const [reason, opensAt] = apiErrorDetails(error)
  if (reason === 'too_early' && opensAt !== undefined) return { kind: 'tooEarly', opensAt }
  // A paid booking that has ended is `completed` once the sweep has passed.
  if (reason === 'ended' || reason === 'completed') return { kind: 'ended' }
  return { kind: 'desk' }
}

// Only a 401 unpairs the tablet; a lost network or a server failure leaves the token alone. A scanned code that is not
// one of ours answers 400 (its shape) or 404, and the customer sees one message for both. A module switched off also
// answers 404, and that is "off", not a wrong code.
export const kioskOutcomeOf = (error: unknown): KioskResultOutcome | { kind: 'unpaired' } => {
  const status = apiErrorStatus(error)
  if (status === UNAUTHORIZED) return { kind: 'unpaired' }
  if (apiErrorCode(error) === 'MODULE_OFF') return { kind: 'off' }
  if (status === BAD_REQUEST || status === NOT_FOUND) return { kind: 'unknown' }
  switch (apiErrorCode(error)) {
    case 'SELF_CHECK_IN_OFF':
      return { kind: 'off' }
    case 'SELF_CHECK_IN_NEEDS_DESK':
      return { kind: 'desk' }
    case 'CHECK_IN_NOT_ALLOWED':
      return refusalOf(error)
    default:
      return { kind: 'failed' }
  }
}
