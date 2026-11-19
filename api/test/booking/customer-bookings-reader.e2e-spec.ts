import { INestApplication } from '@nestjs/common'
import { ClsService } from 'nestjs-cls'

import { BookingOrigin, BookingStatus } from '../../generated/prisma'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { CustomerBookingsReader } from '../../src/booking/customer-summary/customer-bookings.reader'
import { addDays } from '../../src/catalogue/availability/local-time'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { postLedger } from '../../src/sales/ledger/posting'
import { CentreContextStore } from '../../src/tenancy/centre-context.store'
import { TenantDb } from '../../src/tenancy/tenant-db.service'
import { cardBooking, createCardTestApp, JIH, LIMIT_RULE, plusHours } from '../customer-desk/card-fixtures'
import { jihAt } from '../utils/booking.utils'
import { ALL_MODULES_ON, inCentre } from '../utils/centre.utils'

const NOW = new Date('2026-11-04T09:00:00.000Z')
const TODAY = '2026-11-04'
const day = (n: number) => addDays(TODAY, n)
const EVA = PEOPLE_IDS.evaSvobodova
const MANY = PEOPLE_IDS.jihCustomer
const PARTLY = PEOPLE_IDS.jihDebt
const NONE = PEOPLE_IDS.jihWatch

const squashRow = (date: string, startMinute: number, extra: object) => ({
  id: expect.any(String),
  date,
  startMinute,
  endMinute: startMinute + 60,
  minutes: 60,
  activityName: 'Squash',
  resourceName: 'Kurt 4',
  feeMinor: null,
  ...extra,
})
const unpaid = (payLater = false) => ({ state: 'unpaid', payLater, outstandingMinor: 30_000 })

/**
 * Customers design §2.3, §7.2: booking's reader of a customer's bookings for the desk. Upcoming (today first, at most
 * 5), the history count (ever confirmed), the unpaid items exactly as `SETTLEMENT` counts them (fee parts
 * only, less what was settled), the strikes and the BKG-7 rule with and without a lift, and the history pages.
 */
describe('CustomerBookingsReader', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  const ids: Record<string, string> = {}

  beforeAll(async () => {
    ;({ app, db } = await createCardTestApp())
    await inCentre(db, JIH, async (tx) => {
      // Eva: today, two later; one played today, a late cancel (fee due), a paid no-show, a free cancel, history.
      ids.today = (
        await cardBooking(tx, {
          profileId: EVA,
          startsAt: jihAt(TODAY, '18:00'),
          status: BookingStatus.confirmed_unpaid,
          payLater: true,
        })
      ).bookingId
      ids.paid = (
        await cardBooking(tx, {
          profileId: EVA,
          startsAt: jihAt(day(2), '17:00'),
          status: BookingStatus.confirmed_paid,
          paid: true,
        })
      ).bookingId
      ids.later = (
        await cardBooking(tx, {
          profileId: EVA,
          startsAt: jihAt(day(5), '19:00'),
          status: BookingStatus.confirmed_unpaid,
        })
      ).bookingId
      ids.played = (
        await cardBooking(tx, { profileId: EVA, startsAt: jihAt(TODAY, '08:00'), status: BookingStatus.completed })
      ).bookingId
      const lateCancel = await cardBooking(tx, {
        profileId: EVA,
        startsAt: jihAt(day(-10), '18:00'),
        status: BookingStatus.cancelled,
        fee: { kind: 'cancellation_fee', amountMinor: 15_000, dueMinor: 15_000, at: jihAt(day(-10), '08:00') },
      })
      ids.lateCancel = lateCancel.bookingId
      ids.lateCancelOrder = lateCancel.orderId
      ids.noShow = (
        await cardBooking(tx, {
          profileId: EVA,
          startsAt: jihAt(day(-30), '18:00'),
          status: BookingStatus.no_show,
          paid: true,
          fee: { kind: 'no_show_fee', amountMinor: 30_000, dueMinor: null, at: jihAt(day(-30), '19:00') },
        })
      ).bookingId
      ids.freeCancel = (
        await cardBooking(tx, { profileId: EVA, startsAt: jihAt(day(-3), '18:00'), status: BookingStatus.cancelled })
      ).bookingId
      ids.history = (
        await cardBooking(tx, {
          profileId: EVA,
          startsAt: jihAt(day(-200), '18:00'),
          status: BookingStatus.completed,
          origin: BookingOrigin.imported_history,
        })
      ).bookingId
      // Never confirmed: a hold that ran out, a stale hold the sweep has not reached.
      await cardBooking(tx, { profileId: EVA, startsAt: jihAt(day(-1), '12:00'), status: BookingStatus.expired })
      await cardBooking(tx, {
        profileId: EVA,
        startsAt: jihAt(day(1), '12:00'),
        status: BookingStatus.held,
        holdExpiresAt: plusHours(NOW, -1),
      })
      // Seven upcoming bookings of another customer: the card shows the first five.
      for (const n of [7, 1, 6, 2, 5, 3, 4])
        await cardBooking(tx, {
          profileId: MANY,
          startsAt: jihAt(day(n), '07:00'),
          status: BookingStatus.confirmed_unpaid,
        })
      // A paid booking whose 400 Kč fee part is more than its 300 Kč payment covers; a fixed fee; an unpaid charge.
      await cardBooking(tx, {
        profileId: PARTLY,
        startsAt: jihAt(day(-5), '20:00'),
        status: BookingStatus.cancelled,
        paid: true,
        fee: { kind: 'cancellation_fee', amountMinor: 40_000, dueMinor: 40_000, at: jihAt(day(-5), '19:00') },
      })
      await cardBooking(tx, {
        profileId: PARTLY,
        startsAt: jihAt(day(-6), '20:00'),
        status: BookingStatus.cancelled,
        fee: { kind: 'cancellation_fee', amountMinor: 12_300, dueMinor: 12_300, at: jihAt(day(-6), '19:00') },
      })
      await cardBooking(tx, {
        profileId: PARTLY,
        startsAt: jihAt(day(-7), '20:00'),
        status: BookingStatus.completed,
        payLater: true,
      })
    })
  })

  afterAll(async () => {
    await app.close()
  })

  /** As a jih request would: the centre in CLS, the reader in one tenant transaction as bts_app. */
  const read = <T>(
    fn: (reader: CustomerBookingsReader, tx: Parameters<Parameters<TenantDb['run']>[1]>[0]) => Promise<T>,
  ) =>
    app.get(ClsService).run(() => {
      app.get(CentreContextStore).set({
        id: JIH,
        slug: 'jih',
        timezone: 'Europe/Prague',
        currency: 'CZK',
        status: 'active',
        kind: 'standard',
        trialExpiresAt: null,
        webHost: 'jih.bookthesport.test',
        modules: ALL_MODULES_ON,
      })
      return app.get(TenantDb).run(JIH, (tx) => fn(app.get(CustomerBookingsReader), tx))
    })
  const setLimit = (data: { bookingLimitLiftedAt?: Date | null; rule?: Partial<typeof LIMIT_RULE> }) =>
    inCentre(db, JIH, async (tx) => {
      if (data.bookingLimitLiftedAt !== undefined)
        await tx.customerProfile.update({
          where: { id: EVA },
          data: { bookingLimitLiftedAt: data.bookingLimitLiftedAt },
        })
      await tx.centreSettings.update({ where: { centreId: JIH }, data: { ...LIMIT_RULE, ...data.rule } })
    })

  describe('card', () => {
    it("lists today's booking first, then the later ones, and counts every booking ever confirmed", async () => {
      const card = await read((reader, tx) => reader.card(tx, EVA, NOW))
      expect(card.upcoming).toEqual([
        squashRow(TODAY, 18 * 60, { id: ids.today, status: 'confirmed_unpaid', payment: unpaid(true) }),
        squashRow(day(2), 17 * 60, {
          id: ids.paid,
          status: 'confirmed_paid',
          payment: { state: 'paid', payLater: false, outstandingMinor: 0 },
        }),
        squashRow(day(5), 19 * 60, { id: ids.later, status: 'confirmed_unpaid', payment: unpaid() }),
      ])
      // Played, late cancel, no-show, free cancel and imported history count; the run-out and stale holds do not.
      expect(card.historyCount).toBe(8)
    })

    it('shows at most five upcoming bookings, earliest first', async () => {
      const card = await read((reader, tx) => reader.card(tx, MANY, NOW))
      expect(card.upcoming.map((row) => row.date)).toEqual([1, 2, 3, 4, 5].map(day))
      expect(card.historyCount).toBe(7)
    })

    it('lists the unpaid fee with its booking and tier, and the played charge, as the ledger owes them', async () => {
      const card = await read((reader, tx) => reader.card(tx, EVA, NOW))
      // The paid no-show's fee came out of the payment (no due part); an upcoming charge is not due; imported history
      // holds no money. A played unpaid charge is debt (payments design §2.2, it was "fees only" under the interim).
      expect(card.debt).toEqual({
        owedMinor: 45_000,
        items: [
          {
            orderId: ids.lateCancelOrder,
            bookingId: ids.lateCancel,
            kind: 'cancellation_fee',
            amountMinor: 15_000,
            outstandingMinor: 15_000,
            dueAt: jihAt(day(-10), '08:00'),
            booking: {
              date: day(-10),
              startMinute: 18 * 60,
              activityName: 'Squash',
              resourceName: 'Kurt 4',
              payLater: false,
            },
            feeRateBp: 5000,
            label: null,
          },
          {
            orderId: expect.any(String),
            bookingId: ids.played,
            kind: 'charge',
            amountMinor: 30_000,
            outstandingMinor: 30_000,
            dueAt: jihAt(TODAY, '09:00'),
            booking: {
              date: TODAY,
              startMinute: 8 * 60,
              activityName: 'Squash',
              resourceName: 'Kurt 4',
              payLater: false,
            },
            feeRateBp: null,
            label: null,
          },
        ],
      })
    })

    it('lists a fee part only for what the settlement does not cover, and a fixed fee without a rate', async () => {
      const card = await read((reader, tx) => reader.card(tx, PARTLY, NOW))
      expect(card.debt.owedMinor).toBe(10_000 + 12_300 + 30_000)
      expect(
        card.debt.items.map(({ amountMinor, outstandingMinor, feeRateBp, kind }) => ({
          amountMinor,
          outstandingMinor,
          feeRateBp,
          kind,
        })),
      ).toEqual([
        // Oldest due first: the played pay-later charge, which counts now (payments design §2.2), the 123 Kč fee (no 41 %
        // tier on a 300 Kč booking), then the 400 Kč one less the 300 Kč paid.
        { kind: 'charge', amountMinor: 30_000, outstandingMinor: 30_000, feeRateBp: null },
        { kind: 'cancellation_fee', amountMinor: 12_300, outstandingMinor: 12_300, feeRateBp: null },
        { kind: 'cancellation_fee', amountMinor: 40_000, outstandingMinor: 10_000, feeRateBp: null },
      ])
      const parts = await read((_reader, tx) =>
        tx.orderDuePart.count({ where: { order: { customerProfileId: PARTLY } } }),
      )
      expect(parts).toBe(5)
    })

    it('has no items and nothing owed for a customer without bookings', async () => {
      const card = await read((reader, tx) => reader.card(tx, NONE, NOW))
      expect(card).toEqual({
        upcoming: [],
        historyCount: 0,
        debt: { owedMinor: 0, items: [] },
        limit: {
          enabled: true,
          count: 2,
          periodDays: 90,
          depositMinor: 100_000,
          strikes: 0,
          lateCancels: 0,
          noShows: 0,
          limited: false,
          liftedAt: null,
        },
        topUpRule: null,
      })
    })
  })

  describe('limit (BKG-7)', () => {
    afterEach(async () => {
      await setLimit({ bookingLimitLiftedAt: null })
    })

    it('counts the late cancel and the no-show in the window: limited without credit', async () => {
      const { limit } = await read((reader, tx) => reader.card(tx, EVA, NOW))
      expect(limit).toEqual({
        enabled: true,
        count: 2,
        periodDays: 90,
        depositMinor: 100_000,
        strikes: 2,
        lateCancels: 1,
        noShows: 1,
        limited: true,
        liftedAt: null,
      })
    })

    it('stops counting the strikes before a lift', async () => {
      const liftedAt = jihAt(day(-20), '12:00')
      await setLimit({ bookingLimitLiftedAt: liftedAt })
      const { limit } = await read((reader, tx) => reader.card(tx, EVA, NOW))
      expect(limit).toEqual(
        expect.objectContaining({ strikes: 1, lateCancels: 1, noShows: 0, limited: false, liftedAt }),
      )
    })

    it('counts only the strikes of the period', async () => {
      await setLimit({ rule: { lateCancelPeriodDays: 20 } })
      const { limit } = await read((reader, tx) => reader.card(tx, EVA, NOW))
      expect(limit).toEqual(expect.objectContaining({ periodDays: 20, strikes: 1, limited: false }))
    })

    it('is not limited while the available credit holds the deposit, in the card and the summaries (credit design §2.5)', async () => {
      const opening = (amountMinor: number) =>
        inCentre(db, JIH, (tx) =>
          postLedger(tx, {
            kind: 'opening_balance',
            actor: { kind: 'import', staffId: null },
            occurredAt: NOW,
            entries: [
              { account: { kind: 'system', system: 'migration_equity' }, amountMinor },
              { account: { kind: 'customer_credit', profileId: EVA }, amountMinor: 0 - amountMinor },
            ],
          }),
        )
      const state = () =>
        read(async (reader, tx) => {
          const summary = (await reader.summaries(tx, [EVA], NOW)).get(EVA)
          return {
            card: (await reader.card(tx, EVA, NOW)).limit.limited,
            limited: summary?.limited,
            creditMinor: summary?.creditMinor,
          }
        })
      await opening(100_000)
      try {
        expect(await state()).toEqual({ card: false, limited: false, creditMinor: 100_000 })
        await inCentre(db, JIH, async (tx) => {
          const account = await tx.paymentGatewayAccount.create({
            data: {
              centreId: JIH,
              provider: 'comgate',
              merchantId: 'reader-merchant',
              secretCiphertext: Buffer.from('not-a-secret'),
              keyRef: 'reader-key',
            },
          })
          await tx.payment.create({
            data: {
              centreId: JIH,
              customerProfileId: EVA,
              gatewayAccountId: account.id,
              provider: 'comgate',
              tender: 'gateway',
              status: 'created',
              amountMinor: 100,
              currency: 'CZK',
              creditReservedMinor: 1,
              createdAt: NOW,
            },
          })
        })
        // The balance holds the deposit; what is available no longer does.
        expect(await state()).toEqual({ card: true, limited: true, creditMinor: 100_000 })
      } finally {
        await inCentre(db, JIH, async (tx) => {
          await tx.payment.deleteMany({ where: { centreId: JIH, customerProfileId: EVA, creditReservedMinor: 1 } })
          await tx.paymentGatewayAccount.deleteMany({ where: { centreId: JIH, merchantId: 'reader-merchant' } })
        })
        await opening(-100_000)
      }
    })

    it('is never limited while the rule is off, and still shows the strikes', async () => {
      await setLimit({ rule: { lateCancelLimitCount: 0 } })
      const { limit } = await read((reader, tx) => reader.card(tx, EVA, NOW))
      expect(limit).toEqual(expect.objectContaining({ enabled: false, count: 0, strikes: 2, limited: false }))
    })
  })

  describe('page', () => {
    it('pages the upcoming bookings by start ascending', async () => {
      const page = await read((reader, tx) => reader.page(tx, MANY, 'upcoming', { pageSize: 3, pageNumber: 1 }, NOW))
      expect({ total: page.total, dates: page.data.map((row) => row.date) }).toEqual({
        total: 7,
        dates: [4, 5, 6].map(day),
      })
    })

    it('pages every other booking ever confirmed by start descending', async () => {
      const page = await read((reader, tx) => reader.page(tx, EVA, 'past', { pageSize: 10, pageNumber: 0 }, NOW))
      expect({ total: page.total, ids: page.data.map((row) => row.id) }).toEqual({
        total: 5,
        ids: [ids.played, ids.freeCancel, ids.lateCancel, ids.noShow, ids.history],
      })
      expect(page.data[2]).toEqual(
        // An ended booking owes what its entries say: the written-down charge is gone, the fee is left.
        squashRow(day(-10), 18 * 60, {
          id: ids.lateCancel,
          status: 'cancelled',
          payment: { state: 'unpaid', payLater: false, outstandingMinor: 15_000 },
          feeMinor: 15_000,
        }),
      )
    })
  })

  describe('summaries', () => {
    afterEach(async () => {
      await setLimit({ bookingLimitLiftedAt: null })
    })

    it('summarises each profile for a search hit or a list row, in one batch', async () => {
      const summaries = await read((reader, tx) => reader.summaries(tx, [EVA, MANY, PARTLY, NONE], NOW))
      expect(summaries).toEqual(
        new Map([
          [
            EVA,
            {
              nextBooking: { date: TODAY, startMinute: 18 * 60, activityName: 'Squash', resourceName: 'Kurt 4' },
              lastVisitDate: TODAY,
              bookingCount: 8,
              owedMinor: 45_000,
              limited: true,
              creditMinor: 0,
            },
          ],
          [
            MANY,
            {
              nextBooking: { date: day(1), startMinute: 7 * 60, activityName: 'Squash', resourceName: 'Kurt 4' },
              lastVisitDate: null,
              bookingCount: 7,
              owedMinor: 0,
              limited: false,
              creditMinor: 0,
            },
          ],
          [
            PARTLY,
            // Two late cancellations with a fee in the window: limited as well.
            {
              nextBooking: null,
              lastVisitDate: day(-7),
              bookingCount: 3,
              owedMinor: 10_000 + 12_300 + 30_000,
              limited: true,
              creditMinor: 0,
            },
          ],
          [
            NONE,
            { nextBooking: null, lastVisitDate: null, bookingCount: 0, owedMinor: 0, limited: false, creditMinor: 0 },
          ],
        ]),
      )
    })

    it('shows no next booking past the end of tomorrow, and agrees with the card on the limit after a lift', async () => {
      const early = await read((reader, tx) => reader.summaries(tx, [MANY], plusHours(NOW, -48)))
      expect(early.get(MANY)?.nextBooking).toBeNull()
      await setLimit({ bookingLimitLiftedAt: jihAt(day(-20), '12:00') })
      const both = await read(async (reader, tx) => ({
        summary: (await reader.summaries(tx, [EVA], NOW)).get(EVA)?.limited,
        card: (await reader.card(tx, EVA, NOW)).limit.limited,
      }))
      expect(both).toEqual({ summary: false, card: false })
    })

    it('answers an empty map for no profiles', async () => {
      expect(await read((reader, tx) => reader.summaries(tx, [], NOW))).toEqual(new Map())
    })
  })

  describe('historyCounts', () => {
    it('counts the bookings ever confirmed per profile, zero for one without', async () => {
      const counts = await read((reader, tx) => reader.historyCounts(tx, [EVA, MANY, NONE]))
      expect(counts).toEqual(
        new Map([
          [EVA, 8],
          [MANY, 7],
          [NONE, 0],
        ]),
      )
    })
  })
})
