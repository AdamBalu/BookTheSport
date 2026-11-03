import { INestApplication } from '@nestjs/common'
import { randomBytes } from 'node:crypto'

import { BookingStatus } from '../../generated/prisma'
import { CATALOGUE_IDS, seedCatalogue } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { seedIdentities } from '../../prisma/seed/identities.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { OrderLineDraft, OrdersService } from '../../src/sales/orders/orders.service'
import { createTestApp, TestAppOptions } from '../create-app'
import { freeSlot } from '../utils/booking.utils'
import { inCentre, OwnerTx, seedTestCentres } from '../utils/centre.utils'
import { postFixtureLedger } from '../utils/ledger.utils'

export const JIH = CENTRE_IDS.jih
const CUSTOMER = PEOPLE_IDS.jihCustomer
const SQUASH = CATALOGUE_IDS.activities.squash
const KURT_4 = CATALOGUE_IDS.resources.squashKurt4

/** A fixed hour on a far-future March day (centre-local times are irrelevant here): no seed books there. */
export const at = (day: number, hour: number): Date => new Date(Date.UTC(2042, 2, day, hour))

/** A price or fee line of the given kind and amount, VAT 21 %. */
export const lineOf = (
  bookingId: string,
  kind: OrderLineDraft['kind'],
  amountMinor: number,
  quantity = 60,
): OrderLineDraft => ({
  kind,
  bookingId,
  addOnId: null,
  priceListId: null,
  priceRowId: null,
  customerGroupId: null,
  label: kind === 'surcharge' ? 'Osvětlení' : null,
  quantity,
  unitPriceMinor: amountMinor,
  amountMinor,
  vatRateBp: 2100,
})

export interface OrderFixtures {
  app: INestApplication
  db: ExtendedPrismaClient
  orders: OrdersService
  inJih: <T>(fn: (tx: OwnerTx) => Promise<T>) => Promise<T>
  /**
   * A booking created confirmed, as the desk writes it (reception-calendar design §8.2): `createDraft` with one charge
   * part due at the end, the Squash Kurt 4 booking on March `day` from `hour` for an hour, then `writeConfirmed` with
   * its revision-0 lines, and the charge posted. `paid` adds the `confirmed_paid` event and a real payment (as the seed).
   * A taken hour moves to the next free time on Kurt 4 (`freeSlot`).
   */
  confirmedBooking: (
    day: number,
    hour: number,
    lines: (bookingId: string) => OrderLineDraft[],
    options?: { status?: BookingStatus; paid?: boolean; endStatus?: BookingStatus },
  ) => Promise<{ orderId: string; bookingId: string }>
}

/** The real AppModule on PGlite with centres, identities and the catalogue seeded. */
export async function orderFixtures(options: TestAppOptions = {}): Promise<OrderFixtures> {
  const app = await createTestApp(options)
  const db = await seedTestCentres(app)
  await seedIdentities(db)
  await seedCatalogue(db)
  const orders = app.get(OrdersService)
  const inJih = <T>(fn: (tx: OwnerTx) => Promise<T>): Promise<T> => inCentre(db, JIH, fn)
  const policy = await inJih((tx) =>
    tx.cancellationPolicy.findFirstOrThrow({ where: { centreId: JIH, archivedAt: null }, select: { id: true } }),
  )

  const confirmedBooking: OrderFixtures['confirmedBooking'] = (day, hour, lines, options = {}) =>
    inJih(async (tx) => {
      const status = options.status ?? BookingStatus.confirmed_unpaid
      const { startsAt, endsAt } = await freeSlot(tx, {
        centreId: JIH,
        resourceIds: [KURT_4],
        startsAt: at(day, hour),
        endsAt: at(day, hour + 1),
        status,
      })
      const order = await orders.createDraft(tx, {
        centreId: JIH,
        payerProfileId: CUSTOMER,
        currency: 'CZK',
        createdByStaffId: null,
        part: { purpose: 'charge', amountMinor: 0, dueAt: endsAt },
        updatedBy: null,
      })
      const booking = await tx.booking.create({
        data: {
          centreId: JIH,
          resourceId: KURT_4,
          activityId: SQUASH,
          orderId: order.id,
          bookerProfileId: CUSTOMER,
          cancellationPolicyId: policy.id,
          status,
          holdExpiresAt: status === BookingStatus.held ? startsAt : null,
          source: 'desk',
          startsAt,
          endsAt,
          payLater: true,
          qrToken: randomBytes(32).toString('base64url'),
        },
        select: { id: true },
      })
      await orders.writeConfirmed(tx, order.id, { lines: lines(booking.id), updatedBy: null })
      if (options.endStatus)
        await tx.booking.update({
          where: { id: booking.id },
          data: { status: options.endStatus, holdExpiresAt: options.endStatus === BookingStatus.held ? endsAt : null },
        })
      if (options.paid)
        await tx.bookingEvent.create({
          data: {
            centreId: JIH,
            bookingId: booking.id,
            kind: 'status_changed',
            fromStatus: 'confirmed_unpaid',
            toStatus: 'confirmed_paid',
            actorKind: 'system',
          },
        })
      await postFixtureLedger(tx, [booking.id])
      return { orderId: order.id, bookingId: booking.id }
    })

  return { app, db, orders, inJih, confirmedBooking }
}
