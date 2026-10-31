import { INestApplication } from '@nestjs/common'
import { randomBytes } from 'node:crypto'
import request from 'supertest'

import {
  BookingEventKind,
  BookingOrigin,
  BookingStatus,
  Currency,
  DuePartPurpose,
  Language,
  NotificationKind,
  OrderLineKind,
} from '../../generated/prisma'
import { CATALOGUE_IDS } from '../../prisma/seed/catalogue.seed'
import { TestUsername } from '../../prisma/seed/identities.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { BenefitReasonSource } from '../../src/benefit-cards/desk/benefit-reason.source'
import { BOOKING_COVERAGE_SELECT, coverageCourtOf } from '../../src/booking/bookings/coverage-courts'
import { PaymentReasonSource } from '../../src/booking/check-in/payment-reason.source'
import {
  ARRIVALS_PATH,
  CANCEL_PATH,
  DAY_PATH,
  MOVE_PATH,
  MOVE_PREVIEW_PATH,
  MY_BOOKINGS_PATH,
  RECEPTION_CALENDAR_PATH,
  RECEPTION_PATH,
  SUMMARY_PATH,
} from '../../src/booking/config'
import { BookingMailSource } from '../../src/booking/notifications/booking-mail.source'
import { CUSTOMERS_TAG } from '../../src/customer/config'
import { BOOKINGS_PATH, CARD_PATH, CUSTOMER_PARAM } from '../../src/customer-desk/config'
import { MailCentre, OutboxRowView } from '../../src/notifications/notification-source.port'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { currentPriceLines, PRICE_LINE_KINDS, TOTAL_LINE_KINDS } from '../../src/sales/orders/order-lines'
import { SETTLEMENT, Settlement } from '../../src/sales/settlement/settlement.port'
import { CHECK_INS } from '../booking/check-in-fixtures'
import { D, jihUrl, KURT_4, NOW, RECEPTION_BOOKINGS } from '../booking/reception-fixtures'
import { createCardTestApp, deskProfile, JIH } from '../customer-desk/card-fixtures'
import { getAuthHeader } from '../utils/auth.utils'
import { jihAt } from '../utils/booking.utils'
import { centreUrl, inCentre, OwnerTx } from '../utils/centre.utils'
import { freezeDate } from '../utils/clock.utils'
import { postFixtureDebt, postFixtureLedger } from '../utils/ledger.utils'

const SQUASH = CATALOGUE_IDS.activities.squash
const KURT_5 = 'ca7a0000-0000-4000-8000-000000020005'
const CUSTOMER = PEOPLE_IDS.jihCustomer
const TODAY = '2026-11-10'
const SOURCE_MINOR = 45_000
/** What the hour the move lands on quotes at the default group's price, so it differs from the source amount. */
const QUOTED_MINOR = 40_000
const SOURCE_LABEL = 'Cena z původního systému'
const HOUR_MS = 3_600_000

interface PlantInput {
  profileId: string
  startsAt: Date
  origin?: BookingOrigin
  status?: BookingStatus
  amountMinor?: number
  label?: string | null
  resourceId?: string
}

const money = (state: string, settledMinor: number, outstandingMinor: number, payLater = false) => ({
  state,
  payLater,
  settledMinor,
  outstandingMinor,
})

/**
 * Data migration design §7.3, §20 cases 1 and 2: an `imported` line is a price line for every reader, and only a future
 * imported booking's is money. Rows are planted as I11 will write them: one `imported` line, a charge part and a posting
 * only for a future booking, nothing in the ledger for history.
 */
describe('Imported order lines', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient

  const onJih = <T>(fn: (tx: OwnerTx) => Promise<T>) => inCentre(db, JIH, fn)
  const staffGet = (url: string, identity: TestUsername = 'test-reception') =>
    request(app.getHttpServer()).get(url).set(getAuthHeader(identity))
  const newProfile = () => onJih((tx) => deskProfile(tx, { firstName: 'Iva', lastName: 'Převzatá', phoneE164: null }))

  const plant = (input: PlantInput): Promise<{ bookingId: string; orderId: string }> =>
    onJih(async (tx) => {
      const origin = input.origin ?? BookingOrigin.imported
      const amountMinor = input.amountMinor ?? SOURCE_MINOR
      const status = input.status ?? BookingStatus.confirmed_unpaid
      const endsAt = new Date(input.startsAt.getTime() + HOUR_MS)
      const policy = await tx.cancellationPolicy.findFirstOrThrow({ where: { archivedAt: null } })
      const order = await tx.order.create({
        data: { centreId: JIH, customerProfileId: input.profileId, currency: Currency.CZK },
      })
      const booking = await tx.booking.create({
        data: {
          centreId: JIH,
          resourceId: input.resourceId ?? KURT_4,
          activityId: SQUASH,
          orderId: order.id,
          bookerProfileId: input.profileId,
          cancellationPolicyId: policy.id,
          status,
          source: 'desk',
          origin,
          startsAt: input.startsAt,
          endsAt,
          qrToken: randomBytes(32).toString('base64url'),
        },
      })
      await tx.orderLine.create({
        data: {
          centreId: JIH,
          orderId: order.id,
          bookingId: booking.id,
          kind: OrderLineKind.imported,
          label: input.label === undefined ? SOURCE_LABEL : input.label,
          quantity: 1,
          unitPriceMinor: amountMinor,
          amountMinor,
          vatRateBp: 2100,
        },
      })
      await tx.bookingEvent.create({
        data: {
          centreId: JIH,
          bookingId: booking.id,
          kind: BookingEventKind.created,
          toStatus: status,
          actorKind: 'import',
        },
      })
      if (origin === BookingOrigin.imported) {
        await tx.orderDuePart.create({
          data: {
            centreId: JIH,
            orderId: order.id,
            seq: 1,
            purpose: DuePartPurpose.charge,
            amountMinor,
            dueAt: endsAt,
          },
        })
        await postFixtureLedger(tx, [booking.id])
      }
      return { bookingId: booking.id, orderId: order.id }
    })

  const stored = (bookingId: string) =>
    onJih((tx) =>
      tx.booking.findUniqueOrThrow({
        where: { id: bookingId },
        select: {
          status: true,
          version: true,
          order: { select: { dueParts: { select: { purpose: true, amountMinor: true }, orderBy: { seq: 'asc' } } } },
          orderLines: { select: { kind: true, revision: true, amountMinor: true }, orderBy: { id: 'asc' } },
        },
      }),
    )
  const panel = async (bookingId: string) => {
    const res = await staffGet(jihUrl(`${RECEPTION_BOOKINGS}/${bookingId}`))
    expect({ status: res.status, body: res.status === 200 ? null : res.body }).toEqual({ status: 200, body: null })
    return res.body as { totalMinor: number; payment: unknown; lines: unknown[]; customerDebtMinor: number }
  }
  /** Every transaction that touches the booking's order sums to 0, and the rows are read by the booking's balance. */
  const ledgerOf = (bookingId: string) =>
    onJih(async (tx) => {
      const entries = await tx.ledgerEntry.findMany({
        where: { bookingId },
        select: { transactionId: true, amountMinor: true, account: { select: { kind: true } } },
      })
      const transactions = await tx.ledgerEntry.groupBy({
        by: ['transactionId'],
        where: { transactionId: { in: entries.map((entry) => entry.transactionId) } },
        _sum: { amountMinor: true },
        orderBy: { transactionId: 'asc' },
      })
      return {
        orderBalance: Number(
          entries.filter((entry) => entry.account.kind === 'order').reduce((sum, entry) => sum + entry.amountMinor, 0n),
        ),
        unbalanced: transactions.filter((row) => row._sum.amountMinor !== 0n).length,
      }
    })

  beforeAll(async () => {
    ;({ app, db } = await createCardTestApp())
  })

  beforeEach(() => {
    freezeDate(NOW)
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  afterAll(async () => {
    await app.close()
  })

  describe('the line kinds', () => {
    it('hold imported among the price lines and the total lines, and never the fees', () => {
      expect(PRICE_LINE_KINDS).toContain(OrderLineKind.imported)
      expect(TOTAL_LINE_KINDS).toContain(OrderLineKind.imported)
      expect(TOTAL_LINE_KINDS).not.toContain(OrderLineKind.cancellation_fee)
      expect(TOTAL_LINE_KINDS).not.toContain(OrderLineKind.no_show_fee)
    })

    it('currentPriceLines returns it, on its revision', () => {
      const imported = { kind: OrderLineKind.imported, revision: 0 }
      const reversal = { kind: OrderLineKind.reversal, revision: 1 }
      const court = { kind: OrderLineKind.court_time, revision: 1 }
      const fee = { kind: OrderLineKind.cancellation_fee, revision: 0 }
      expect(currentPriceLines([imported, fee])).toEqual([imported])
      expect(currentPriceLines([imported, reversal, court, fee])).toEqual([court])
    })
  })

  describe('total reads the source amount', () => {
    let profileId: string
    let bookingId: string
    let orderId: string
    const startsAt = jihAt(D, '09:00')

    beforeAll(async () => {
      profileId = await newProfile()
      ;({ bookingId, orderId } = await plant({ profileId, startsAt }))
    })

    it('in calendar.mapper', async () => {
      const res = await staffGet(jihUrl(`/${RECEPTION_PATH}/${RECEPTION_CALENDAR_PATH}/${DAY_PATH}`)).query({
        activityId: SQUASH,
        date: D,
      })
      expect(res.status).toBe(200)
      const block = (res.body.bookings as { id: string; origin: string; payment: unknown }[]).find(
        (row) => row.id === bookingId,
      )
      expect(block).toMatchObject({
        origin: 'imported',
        payment: { state: 'unpaid', outstandingMinor: SOURCE_MINOR },
      })
    })

    it('in arrivals.mapper', async () => {
      const soon = await plant({
        profileId: await newProfile(),
        startsAt: jihAt(TODAY, '10:30'),
        amountMinor: 12_300,
      })
      const res = await staffGet(jihUrl(`${CHECK_INS}/${ARRIVALS_PATH}`))
      expect(res.status).toBe(200)
      const row = (res.body.items as { bookingId: string; payment: unknown }[]).find(
        (item) => item.bookingId === soon.bookingId,
      )
      expect(row?.payment).toEqual({ state: 'unpaid', outstandingMinor: 12_300 })
    })

    it('in reception-booking.mapper, with the source line in the current lines', async () => {
      const body = await panel(bookingId)
      expect(body).toMatchObject({
        totalMinor: SOURCE_MINOR,
        payment: { state: 'unpaid', settledMinor: 0, outstandingMinor: SOURCE_MINOR },
      })
      expect(body.lines).toEqual([
        {
          kind: 'imported',
          label: SOURCE_LABEL,
          addOnId: null,
          resourceId: KURT_4,
          quantity: 1,
          unitPriceMinor: SOURCE_MINOR,
          amountMinor: SOURCE_MINOR,
          vatRateBp: 2100,
          startsAt: null,
          endsAt: null,
        },
      ])
    })

    it('in my-bookings.mapper, for the customer', async () => {
      const own = await plant({ profileId: CUSTOMER, startsAt: jihAt(D, '11:00') })
      const list = centreUrl('jih', `/${MY_BOOKINGS_PATH}`)
      const detail = await staffGet(`${list}/${own.bookingId}`, 'test-customer')
      expect(detail.status).toBe(200)
      expect(detail.body).toMatchObject({
        totalMinor: SOURCE_MINOR,
        payment: money('unpaid', 0, SOURCE_MINOR),
        lines: [{ kind: 'imported', label: SOURCE_LABEL, amountMinor: SOURCE_MINOR }],
      })
      const page = await staffGet(list, 'test-customer').query({ scope: 'upcoming' })
      expect(page.status).toBe(200)
      expect(
        (page.body.data as { id: string; totalMinor: number }[]).find((row) => row.id === own.bookingId),
      ).toMatchObject({ totalMinor: SOURCE_MINOR })
    })

    it('in customer-bookings.reader', async () => {
      const res = await staffGet(
        centreUrl('jih', `/${CUSTOMERS_TAG}/${CARD_PATH.replace(`:${CUSTOMER_PARAM}`, profileId)}`),
      )
      expect(res.status).toBe(200)
      expect(res.body.bookings.upcoming).toEqual([
        expect.objectContaining({
          id: bookingId,
          payment: { state: 'unpaid', payLater: false, outstandingMinor: SOURCE_MINOR },
        }),
      ])
    })

    it('in booking-mail.source', async () => {
      const row: OutboxRowView = {
        id: 'unused',
        kind: NotificationKind.booking_confirmed,
        language: Language.cs,
        recipientProfileId: profileId,
        payload: { orderId },
        dedupeKey: 'unused',
        createdAt: new Date(NOW),
      }
      const centre: MailCentre = {
        id: JIH,
        slug: 'jih',
        name: 'Jih',
        timezone: 'Europe/Prague',
        currency: Currency.CZK,
        origin: 'http://jih.example.test',
        logoUrl: null,
        contact: { phone: null, email: null, addressLines: [] },
        look: { accentColor: '#000000', secondaryColor: '#000000', fontPairKey: 'default' },
      }
      const mail = await onJih((tx) => new BookingMailSource().load(tx, row, centre, new Date(NOW)))
      const blocks = mail !== null && 'blocks' in mail ? mail.blocks : []
      const price = blocks.flatMap((block) =>
        block.kind === 'text' && block.text.startsWith('Cena') ? [block.text] : [],
      )
      expect(price.map((text) => text.replace(/\s/g, ' '))).toEqual(['Cena 450 Kč · zaplatíte na recepci'])
    })

    it('in coverage-courts: the source amount is all play, so a card covers it', async () => {
      const row = await onJih((tx) =>
        tx.booking.findUniqueOrThrow({ where: { id: bookingId }, select: BOOKING_COVERAGE_SELECT }),
      )
      expect(coverageCourtOf(row, 0)).toEqual({
        bookingId,
        resourceId: KURT_4,
        minutes: 60,
        playMinor: SOURCE_MINOR,
        totalMinor: SOURCE_MINOR,
        settledByOthersMinor: 0,
      })
    })

    it('in payment-reason.source', async () => {
      const subject = {
        bookingId,
        orderId,
        bookerProfileId: profileId,
        activityId: SQUASH,
        date: D,
        startsAt,
        endsAt: new Date(startsAt.getTime() + HOUR_MS),
        payLater: false,
        settledMinor: 0,
      }
      const source = new PaymentReasonSource(app.get<Settlement>(SETTLEMENT))
      const findings = await onJih((tx) => source.evaluate(tx, [subject], new Date(NOW)))
      expect(findings.get(bookingId)?.reasons).toEqual([
        expect.objectContaining({ kind: 'unpaid', amountMinor: SOURCE_MINOR }),
      ])
    })

    it('in benefit-reason.source: the desk sees what the cards leave of the source amount', async () => {
      const carded = await plant({ profileId: await newProfile(), startsAt: jihAt(D, '13:00') })
      const remainder = await onJih(async (tx) => {
        const provider = await tx.benefitProvider.findFirstOrThrow({ where: { name: 'MultiSport' } })
        await tx.benefitCardUse.create({
          data: {
            centreId: JIH,
            bookingId: carded.bookingId,
            providerId: provider.id,
            cardsDeclared: 1,
            minutesPerCard: 30,
          },
        })
        const subject = {
          bookingId: carded.bookingId,
          orderId: carded.orderId,
          bookerProfileId: profileId,
          activityId: SQUASH,
          date: D,
          startsAt: jihAt(D, '13:00'),
          endsAt: jihAt(D, '14:00'),
          payLater: false,
          settledMinor: 0,
        }
        return new BenefitReasonSource().evaluate(tx, [subject])
      })
      // One card of 30 minutes covers half of an hour's 450 Kč.
      expect(remainder.get(carded.bookingId)?.reasons).toEqual([
        expect.objectContaining({ kind: 'verify_benefit', amountMinor: SOURCE_MINOR / 2 }),
      ])
    })
  })

  describe('a move', () => {
    it('reverses the imported line: reversal negative, total right, due part right', async () => {
      const profileId = await newProfile()
      const { bookingId } = await plant({ profileId, startsAt: jihAt(D, '15:00') })
      const target = { resourceId: KURT_5, startsAt: jihAt(D, '17:00').toISOString() }
      const url = (route: string) => jihUrl(`${RECEPTION_BOOKINGS}/${bookingId}/${route}`)
      const post = (route: string, body: object) =>
        request(app.getHttpServer()).post(url(route)).set(getAuthHeader('test-reception')).send(body)

      const preview = await post(MOVE_PREVIEW_PATH, target)
      expect(preview.status).toBe(200)
      expect(preview.body).toMatchObject({ fromTotalMinor: SOURCE_MINOR, toTotalMinor: QUOTED_MINOR })
      const moved = await post(MOVE_PATH, {
        ...target,
        expectedFingerprint: preview.body.fingerprint,
        expectedVersion: 0,
      })
      expect({ status: moved.status, code: moved.body.code }).toEqual({ status: 200, code: undefined })

      const row = await stored(bookingId)
      expect(row.orderLines).toEqual([
        { kind: 'imported', revision: 0, amountMinor: SOURCE_MINOR },
        { kind: 'reversal', revision: 1, amountMinor: -SOURCE_MINOR },
        { kind: 'court_time', revision: 1, amountMinor: QUOTED_MINOR },
      ])
      expect(row.order.dueParts).toEqual([{ purpose: 'charge', amountMinor: QUOTED_MINOR }])
      const after = await panel(bookingId)
      expect(after.totalMinor).toBe(QUOTED_MINOR)
      expect(after.lines).toEqual([expect.objectContaining({ kind: 'court_time', amountMinor: QUOTED_MINOR })])
      expect(await ledgerOf(bookingId)).toEqual({ orderBalance: QUOTED_MINOR, unbalanced: 0 })
    })
  })

  describe('a cancel', () => {
    const cancel = (bookingId: string, expectedFeeMinor: number) =>
      request(app.getHttpServer())
        .post(jihUrl(`${RECEPTION_BOOKINGS}/${bookingId}/${CANCEL_PATH}`))
        .set(getAuthHeader('test-reception'))
        .send({ expectedFeeMinor, expectedVersion: 0 })

    it('writes the charge share down, so nothing stays owed', async () => {
      const { bookingId } = await plant({ profileId: await newProfile(), startsAt: jihAt(D, '19:00') })
      expect(await ledgerOf(bookingId)).toEqual({ orderBalance: SOURCE_MINOR, unbalanced: 0 })
      const res = await cancel(bookingId, 0)
      expect({ status: res.status, code: res.body.code }).toEqual({ status: 200, code: undefined })
      expect((await stored(bookingId)).status).toBe('cancelled')
      expect(await ledgerOf(bookingId)).toEqual({ orderBalance: 0, unbalanced: 0 })
    })

    it('charges a late fee on the source amount', async () => {
      // jih's tiers: under 24 hours is 25 %, and this one starts in 23.
      const startsAt = jihAt('2026-11-11', '09:00')
      const { bookingId } = await plant({ profileId: await newProfile(), startsAt, resourceId: KURT_5 })
      const feeMinor = SOURCE_MINOR / 4
      const res = await cancel(bookingId, feeMinor)
      expect({ status: res.status, code: res.body.code }).toEqual({ status: 200, code: undefined })
      const row = await stored(bookingId)
      expect(row.orderLines).toEqual([
        { kind: 'imported', revision: 0, amountMinor: SOURCE_MINOR },
        { kind: 'cancellation_fee', revision: 0, amountMinor: feeMinor },
      ])
      expect(await ledgerOf(bookingId)).toEqual({ orderBalance: feeMinor, unbalanced: 0 })
    })
  })

  describe('history with imported lines and no account', () => {
    let profileId: string
    let bookingId: string
    const date = '2026-11-02'

    beforeAll(async () => {
      profileId = await newProfile()
      ;({ bookingId } = await plant({
        profileId,
        startsAt: jihAt(date, '10:00'),
        origin: BookingOrigin.imported_history,
        status: BookingStatus.completed,
      }))
    })

    it('owes 0 by the ledger, with no due part and no account', async () => {
      const settlement = app.get<Settlement>(SETTLEMENT)
      const now = new Date(NOW)
      const facts = await onJih(async (tx) => ({
        parts: await tx.orderDuePart.count({ where: { order: { bookings: { some: { id: bookingId } } } } }),
        owed: await settlement.owedPastDue(tx, profileId, now),
        outstanding: await settlement.outstandingPastDue(tx, profileId, now),
        byBooking: (await settlement.outstandingByBooking(tx, [bookingId])).get(bookingId),
        accounts: await tx.ledgerAccount.count({ where: { order: { bookings: { some: { id: bookingId } } } } }),
      }))
      expect(facts).toEqual({ parts: 0, owed: 0, outstanding: [], byBooking: 0, accounts: 0 })
    })

    it('shows the source amount in the panel and asks for nothing', async () => {
      const body = await panel(bookingId)
      expect(body).toMatchObject({
        totalMinor: SOURCE_MINOR,
        customerDebtMinor: 0,
        payment: { state: 'paid', settledMinor: 0, outstandingMinor: 0 },
      })
      expect(body.lines).toEqual([expect.objectContaining({ kind: 'imported', amountMinor: SOURCE_MINOR })])
    })

    it('reads owing nothing on the calendar, the hover card and the customer card', async () => {
      const day = await staffGet(jihUrl(`/${RECEPTION_PATH}/${RECEPTION_CALENDAR_PATH}/${DAY_PATH}`)).query({
        activityId: SQUASH,
        date,
      })
      expect(day.status).toBe(200)
      expect(
        (day.body.bookings as { id: string; payment: unknown }[]).find((row) => row.id === bookingId),
      ).toMatchObject({
        attention: null,
        payment: { state: 'paid', outstandingMinor: 0 },
      })

      const hover = await staffGet(jihUrl(`${RECEPTION_BOOKINGS}/${bookingId}/${SUMMARY_PATH}`))
      expect(hover.status).toBe(200)
      expect(hover.body).toMatchObject({ debtMinor: 0, payment: { state: 'paid', outstandingMinor: 0 } })

      const card = await staffGet(
        centreUrl('jih', `/${CUSTOMERS_TAG}/${CARD_PATH.replace(`:${CUSTOMER_PARAM}`, profileId)}`),
      )
      expect(card.status).toBe(200)
      expect(card.body.debt).toEqual({ owedMinor: 0, items: [] })
      const past = await staffGet(
        centreUrl('jih', `/${CUSTOMERS_TAG}/${BOOKINGS_PATH.replace(`:${CUSTOMER_PARAM}`, profileId)}`),
      ).query({ scope: 'past' })
      expect(past.status).toBe(200)
      expect(past.body.data).toEqual([
        expect.objectContaining({
          id: bookingId,
          payment: { state: 'paid', payLater: false, outstandingMinor: 0 },
        }),
      ])
    })

    it('reads owing nothing to the customer', async () => {
      const own = await plant({
        profileId: CUSTOMER,
        startsAt: jihAt(date, '12:00'),
        origin: BookingOrigin.imported_history,
        status: BookingStatus.completed,
      })
      const res = await staffGet(centreUrl('jih', `/${MY_BOOKINGS_PATH}/${own.bookingId}`), 'test-customer')
      expect(res.status).toBe(200)
      expect(res.body).toMatchObject({
        totalMinor: SOURCE_MINOR,
        payment: { state: 'paid', settledMinor: 0, outstandingMinor: 0 },
      })
    })
  })

  describe('an imported fee debt line', () => {
    it('reads with its own label through originOf, and stays out of the booking total', async () => {
      const profileId = await newProfile()
      const { bookingId, orderId } = await plant({
        profileId,
        startsAt: jihAt('2026-11-03', '10:00'),
        origin: BookingOrigin.imported_history,
        status: BookingStatus.completed,
      })
      const label = 'Pozdní zrušení ze starého systému'
      await onJih(async (tx) => {
        const part = await tx.orderDuePart.create({
          data: {
            centreId: JIH,
            orderId,
            seq: 1,
            purpose: DuePartPurpose.fee,
            amountMinor: 5_000,
            dueAt: new Date('2026-11-05T09:00:00.000Z'),
          },
        })
        await tx.orderLine.create({
          data: {
            centreId: JIH,
            orderId,
            bookingId,
            kind: OrderLineKind.cancellation_fee,
            label,
            quantity: 1,
            unitPriceMinor: 5_000,
            amountMinor: 5_000,
            vatRateBp: 2100,
          },
        })
        await postFixtureDebt(tx, { id: part.id, orderId, amountMinor: 5_000 }, bookingId)
      })
      const card = await staffGet(
        centreUrl('jih', `/${CUSTOMERS_TAG}/${CARD_PATH.replace(`:${CUSTOMER_PARAM}`, profileId)}`),
      )
      expect(card.status).toBe(200)
      expect(card.body.debt).toEqual({
        owedMinor: 5_000,
        items: [
          expect.objectContaining({
            bookingId,
            kind: 'cancellation_fee',
            outstandingMinor: 5_000,
            feeRateBp: null,
            label,
          }),
        ],
      })
      const body = await panel(bookingId)
      expect(body.totalMinor).toBe(SOURCE_MINOR)
      expect(body.customerDebtMinor).toBe(5_000)
    })
  })
})
