import { BookingStatus } from '../../generated/prisma'
import { CATALOGUE_IDS } from '../../prisma/seed/catalogue.seed'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { ownerBooking } from '../utils/booking.utils'
import { inCentre } from '../utils/centre.utils'

export interface DeskProfileInput {
  firstName: string
  lastName: string
  phoneE164?: string
  email?: string
  customerNumber?: string
  mergedIntoId?: string
}

/** A desk profile (no account) with its self person, written as the owner: a fixture for the search and the list. */
export const deskProfile = (db: ExtendedPrismaClient, centreId: string, input: DeskProfileInput): Promise<string> =>
  inCentre(db, centreId, async (tx) => {
    const profile = await tx.customerProfile.create({
      data: {
        centreId,
        language: 'cs',
        phoneE164: input.phoneE164 ?? null,
        emailNormalized: input.email ?? null,
        ...(input.customerNumber === undefined ? {} : { customerNumber: input.customerNumber }),
        ...(input.mergedIntoId === undefined
          ? {}
          : { mergedIntoId: input.mergedIntoId, mergedAt: new Date('2026-10-01T09:00:00Z') }),
      },
      select: { id: true },
    })
    await tx.person.create({
      data: { centreId, customerProfileId: profile.id, firstName: input.firstName, lastName: input.lastName },
    })
    return profile.id
  })

/** A one-hour jih squash booking of `profileId` on Kurt 4 starting at `startsAt`; returns its QR token. */
export const jihSquashBooking = (
  db: ExtendedPrismaClient,
  centreId: string,
  profileId: string,
  startsAt: Date,
  status: BookingStatus = BookingStatus.confirmed_unpaid,
): Promise<string> =>
  inCentre(db, centreId, async (tx) => {
    const { bookingId } = await ownerBooking(tx, {
      centreId,
      profileId,
      activityId: CATALOGUE_IDS.activities.squash,
      resourceId: CATALOGUE_IDS.resources.squashKurt4,
      startsAt,
      endsAt: new Date(startsAt.getTime() + 60 * 60 * 1000),
      status,
    })
    const { qrToken } = await tx.booking.findUniqueOrThrow({ where: { id: bookingId }, select: { qrToken: true } })
    return qrToken
  })
