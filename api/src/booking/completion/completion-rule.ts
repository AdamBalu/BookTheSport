/**
 * What the current mode says of an ended booking (check-in design §2.4). Pure (depcruise `check-in-pure`): the mode
 * mirrors the Prisma enum structurally, so a row from the generated client is accepted as it is.
 */
import { CheckInReason } from '../check-in/check-in-reasons.port'

export const shouldComplete = (mode: 'when_needed' | 'off' | 'everyone', reasons: readonly CheckInReason[]): boolean =>
  mode === 'off' || (mode === 'when_needed' && reasons.length === 0)
