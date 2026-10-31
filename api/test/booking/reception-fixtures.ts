import { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { CATALOGUE_IDS } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { TestUsername } from '../../prisma/seed/identities.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { BOOKINGS_PATH, RECEPTION_PATH } from '../../src/booking/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { cardBooking, JIH, plusHours } from '../customer-desk/card-fixtures'
import { getAuthHeader } from '../utils/auth.utils'
import { ownerBooking } from '../utils/booking.utils'
import { centreUrl, inCentre } from '../utils/centre.utils'
import { createSupportGrant, deleteSupportGrants } from '../utils/support.utils'

/** Tuesday 10 November 2026, 10:00 at jih (CET): the clock of every reception panel test unless it moves it. */
export const NOW = '2026-11-10T09:00:00.000Z'
/** Thursday (never the seeded Wednesday closure). */
export const D = '2026-11-12'
export const EVA = PEOPLE_IDS.evaSvobodova
export const KURT_4 = CATALOGUE_IDS.resources.squashKurt4
export const RECEPTION_BOOKINGS = `/${RECEPTION_PATH}/${BOOKINGS_PATH}`

export const jihUrl = (path: string): string => centreUrl('jih', path)

/**
 * Eva's debt: a booking cancelled on 1 November with a 150 Kč fee, due at once and unpaid (BKG-13), and its strike.
 * Leaves her at 1 of jih's 2 strikes.
 */
export const seedEvaDebt = (db: ExtendedPrismaClient) =>
  inCentre(db, JIH, (tx) =>
    cardBooking(tx, {
      profileId: EVA,
      startsAt: new Date('2026-11-01T17:00:00.000Z'),
      status: 'cancelled',
      fee: {
        kind: 'cancellation_fee',
        amountMinor: 15_000,
        dueMinor: 15_000,
        at: new Date('2026-11-01T09:00:00.000Z'),
      },
    }),
  )

/** A sever booking: its id on a jih url is a foreign id (XC-3). */
export const severBookingId = async (db: ExtendedPrismaClient): Promise<string> =>
  (
    await inCentre(db, CENTRE_IDS.sever, (tx) =>
      ownerBooking(tx, {
        centreId: CENTRE_IDS.sever,
        profileId: PEOPLE_IDS.severCustomer,
        activityId: CATALOGUE_IDS.activities.severTennis,
        resourceId: CATALOGUE_IDS.resources.severCourt1,
        startsAt: new Date('2026-11-12T09:00:00.000Z'),
        endsAt: new Date('2026-11-12T10:00:00.000Z'),
        status: 'confirmed_unpaid',
      }),
    )
  ).bookingId

/** Every booking still taking place is cancelled, so the next test finds free courts (no constraint on those). */
export const cancelActiveBookings = (db: ExtendedPrismaClient) =>
  inCentre(db, JIH, (tx) =>
    tx.booking.updateMany({
      where: { status: { notIn: ['cancelled', 'expired'] }, origin: { not: 'imported_history' } },
      data: { status: 'cancelled', holdExpiresAt: null },
    }),
  )

/**
 * Design §12.1 beyond the staff matrix: test-sever-reception on jih and an active support grant holder get the
 * unknown-route 404 (no support route reaches the calendar).
 */
export async function expectNoForeignStaffOrSupport(
  app: INestApplication,
  db: ExtendedPrismaClient,
  url: string,
): Promise<void> {
  const get = (identity: TestUsername) => request(app.getHttpServer()).get(url).set(getAuthHeader(identity))
  const sever = await get('test-sever-reception')
  expect({ status: sever.status, code: sever.body.code }).toEqual({ status: 404, code: 'NOT_FOUND' })
  try {
    await createSupportGrant(db, 'active')
    const support = await get('test-platform-admin')
    expect({ status: support.status, code: support.body.code }).toEqual({ status: 404, code: 'NOT_FOUND' })
  } finally {
    await deleteSupportGrants(db)
  }
}

/** The personal-data log rows of `kind` for Eva. */
export const viewsOf = (db: ExtendedPrismaClient, kind: 'hover_view' | 'booking_view') =>
  inCentre(db, JIH, (tx) => tx.personalDataAccess.count({ where: { customerProfileId: EVA, kind } }))

/** A repair closure of Kurt 4 from `from` to `to` hours around NOW; the caller soft-deletes it. */
export const kurt4Closure = (db: ExtendedPrismaClient, from: number, to: number) =>
  inCentre(db, JIH, (tx) =>
    tx.resourceClosure.create({
      data: {
        centreId: JIH,
        resourceId: KURT_4,
        startsAt: plusHours(new Date(NOW), from),
        endsAt: plusHours(new Date(NOW), to),
        reasonKind: 'repair',
        reason: 'Oprava podlahy',
      },
    }),
  )
