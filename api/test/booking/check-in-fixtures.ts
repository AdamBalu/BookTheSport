import { GroupMembershipSource } from '../../generated/prisma'
import { CHECK_INS_PATH, RECEPTION_PATH } from '../../src/booking/config'
import { fromLocalDate, LocalDate } from '../../src/catalogue/availability/local-time'
import { JIH } from '../customer-desk/card-fixtures'
import { OwnerTx } from '../utils/centre.utils'

export const CHECK_INS = `/${RECEPTION_PATH}/${CHECK_INS_PATH}`

export const setCheckInMode = (tx: OwnerTx, checkInMode: 'when_needed' | 'off' | 'everyone') =>
  tx.centreSettings.update({ where: { centreId: JIH }, data: { checkInMode } })

/** A membership row as any writer leaves it: `validUntil` null is open-ended. */
export const membership = (
  tx: OwnerTx,
  input: {
    profileId: string
    groupId: string
    source: GroupMembershipSource
    validFrom: LocalDate
    validUntil: LocalDate | null
    revokedAt?: Date
  },
) =>
  tx.customerGroupMembership.create({
    data: {
      centreId: JIH,
      customerProfileId: input.profileId,
      groupId: input.groupId,
      source: input.source,
      validFrom: fromLocalDate(input.validFrom),
      validUntil: input.validUntil === null ? null : fromLocalDate(input.validUntil),
      ...(input.revokedAt ? { revokedAt: input.revokedAt } : {}),
    },
  })

/** The profile's self person takes part in the booking, as the booking paths leave it (the fixtures do not). */
export async function participate(tx: OwnerTx, bookingId: string, profileId: string): Promise<void> {
  const self = await tx.person.findFirstOrThrow({ where: { customerProfileId: profileId, relation: 'self' } })
  await tx.bookingParticipant.create({ data: { centreId: JIH, bookingId, personId: self.id } })
}
