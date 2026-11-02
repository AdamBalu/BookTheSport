import { CheckInMode } from '../../../generated/prisma'
import { TenantTx } from '../../sales/settlement/settlement.port'
import { effectiveCheckInMode } from '../../tenancy/centre-modules'

/** What a reader of the mode selects from `centreSettings`: the stored mode with the flag that can overrule it. */
export const CHECK_IN_MODE_SELECT = { checkInMode: true, centre: { select: { moduleCheckIn: true } } } as const

/** The stored mode as it counts: with Check-in off it reads `off`, and the column stays (centre modules design §2, 17). */
export const modeOf = (row: { checkInMode: CheckInMode; centre: { moduleCheckIn: boolean } }): CheckInMode =>
  effectiveCheckInMode(row.checkInMode, row.centre)

/** The centre's mode now, in or out of a request: the flag comes with the row, so a job reads it the same way. */
export async function currentCheckInMode(tx: TenantTx): Promise<CheckInMode> {
  return modeOf(await tx.centreSettings.findFirstOrThrow({ select: CHECK_IN_MODE_SELECT }))
}
