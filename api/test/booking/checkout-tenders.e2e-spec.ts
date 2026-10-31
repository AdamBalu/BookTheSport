import { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { CATALOGUE_IDS } from '../../prisma/seed/catalogue.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { BOOKING_PATH, PRICE_PATH } from '../../src/booking/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { CHECK_PATH, CODES_PATH } from '../../src/products/config'
import { creditBalance } from '../../src/sales/ledger/balances'
import { deskProfile } from '../customer-desk/card-fixtures'
import { checkoutOf, createCode, D, jih, NOW } from '../products/code-fixtures'
import { tenderFixtures } from '../products/tender-fixtures'
import { plantCredit } from '../sales/credit-fixtures'
import { getAuthHeader } from '../utils/auth.utils'
import { freezeDate } from '../utils/clock.utils'
import { clearCentreLedger } from '../utils/ledger.utils'
import { bookingSpecApp, court, freeTheCourts, JIH } from '../utils/my-bookings.utils'
import { CHECK_INS, setCheckInMode } from './check-in-fixtures'

const CUSTOMER = PEOPLE_IDS.jihCustomer
const WATCH = PEOPLE_IDS.jihWatch
const SQUASH = CATALOGUE_IDS.activities.squash
/** Squash on Thursday at 10:00, as test-customer (Členové and Studenti) is priced. */
const COURT_MINOR = 22_000
const refused = (code: string, message: string, details?: string[]) => ({
  statusCode: 409,
  code,
  message,
  ...(details === undefined ? {} : { details }),
})
const NOT_APPLICABLE = refused('PASS_NOT_APPLICABLE', 'This pass cannot be used for this booking.')
const CODE = 'AAAA-BBBB-CCCC-'
let codes = 0
const nextCode = () => {
  codes += 1
  return `${CODE}${String(codes).padStart(4, '0')}`
}

/** Passes design §4.1, §14, §15, plan V5: the tender order on `/booking/price` and `confirm`. E-numbers are §3's. */
describe('Checkout tenders', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let f: ReturnType<typeof tenderFixtures>
  let customer: ReturnType<ReturnType<typeof tenderFixtures>['as']>
  let prepaid: ReturnType<ReturnType<typeof tenderFixtures>['as']>

  const multiSport = async (minutesPerCard: number): Promise<string> =>
    f.onJih(async (tx) => {
      const { id } = await tx.benefitProvider.findFirstOrThrow({
        where: { centreId: JIH, name: 'MultiSport' },
        select: { id: true },
      })
      await tx.benefitProvider.update({ where: { id }, data: { enabled: true } })
      await tx.benefitCoverage.deleteMany({ where: { providerId: id, activityId: SQUASH } })
      await tx.benefitCoverage.create({ data: { centreId: JIH, providerId: id, activityId: SQUASH, minutesPerCard } })
      return id
    })

  /** A booking's entries by account kind, with the transaction's kind. */
  const entriesOf = (bookingId: string) =>
    f.onJih(async (tx) => {
      const own = await tx.ledgerEntry.findMany({ where: { bookingId }, select: { transactionId: true } })
      const rows = await tx.ledgerEntry.findMany({
        where: {
          transactionId: { in: own.map(({ transactionId }) => transactionId) },
          transaction: { kind: { in: ['pass_settlement', 'voucher_redeem'] } },
        },
        select: { amountMinor: true, account: { select: { kind: true } }, transaction: { select: { kind: true } } },
        orderBy: { id: 'asc' },
      })
      return rows
        .map((row) => `${row.transaction.kind} ${row.account.kind} ${String(row.amountMinor)}`)
        .sort((a, b) => a.localeCompare(b))
    })
  const booking = (id: string) =>
    f.onJih((tx) =>
      tx.booking.findUniqueOrThrow({ where: { id }, select: { status: true, payLater: true, version: true } }),
    )
  const usesOf = (bookingId: string) =>
    f.onJih((tx) => tx.passUse.findMany({ where: { bookingId }, select: { delta: true, kind: true, actorKind: true } }))
  const remainingOn = async (passId: string, activityId = SQUASH): Promise<number> =>
    f.onJih(async (tx) => {
      const allowance = await tx.passAllowance.findFirstOrThrow({
        where: { passId, activityId },
        select: { usesGranted: true, uses: { select: { delta: true } } },
      })
      return allowance.uses.reduce((sum, use) => sum + use.delta, allowance.usesGranted)
    })
  const allowanceOf = (passId: string) =>
    f.onJih(async (tx) => {
      const { id } = await tx.passAllowance.findFirstOrThrow({
        where: { passId, activityId: SQUASH },
        select: { id: true },
      })
      return id
    })
  const voucherLeft = (voucherId: string) =>
    f.onJih(async (tx) => {
      const rows = await tx.ledgerEntry.findMany({
        where: { account: { giftVoucherId: voucherId } },
        select: { amountMinor: true },
      })
      return 0 - rows.reduce((sum, row) => sum + Number(row.amountMinor), 0)
    })

  beforeAll(async () => {
    ;({ app, db } = await bookingSpecApp())
    f = tenderFixtures(app, db)
    customer = f.as('test-customer')
    prepaid = f.as('test-customer-watch')
    await f.completeCompany()
  })

  beforeEach(async () => {
    freezeDate(NOW)
    await f.onJih(async (tx) => {
      await freeTheCourts(tx)
      await tx.codeAttempt.deleteMany({ where: { centreId: JIH } })
      await tx.benefitCoverage.deleteMany({ where: { centreId: JIH } })
      await tx.passUse.deleteMany({ where: { centreId: JIH } })
      await tx.payment.deleteMany({ where: { centreId: JIH, tender: 'gateway' } })
      await clearCentreLedger(tx, JIH)
    })
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  afterAll(async () => {
    await app.close()
  })

  describe('security', () => {
    const priceUrl = jih(`/${BOOKING_PATH}/${PRICE_PATH}`)
    const body = { activityId: SQUASH, startsAt: new Date(`${D}T09:00:00.000Z`).toISOString(), minutes: 60 }

    it('refuses a guest’s pass or voucher with a 401', async () => {
      for (const choice of [{ voucherCode: 'JAKYKOLI' }, { passId: '00000000-0000-4000-8000-000000000001' }]) {
        const res = await request(app.getHttpServer())
          .post(priceUrl)
          .send({ ...body, resourceId: court(2), ...choice })
        expect({ status: res.status, code: res.body.code }).toEqual({ status: 401, code: 'UNAUTHORIZED' })
      }
    })

    it('refuses a client-sent amount by the whitelist, and asks for the remainder with a tender', async () => {
      const { orderId } = await customer.hold([{ n: 2 }])
      const shown = { remainder: 'none', expectedFingerprint: 'a'.repeat(64) }
      const sent = await customer.confirm(orderId, { ...shown, voucherMinor: 100, expectedRemainderMinor: 0 })
      expect({ status: sent.status, details: sent.body.details }).toEqual({
        status: 400,
        details: expect.arrayContaining(['property voucherMinor should not exist']),
      })
      for (const tender of [{ voucherCode: 'KOD' }, { pass: { passId: orderId, expectedUses: 1 } }]) {
        const res = await customer.confirm(orderId, { ...shown, ...tender })
        expect({ status: res.status, details: String(res.body.details) }).toEqual({
          status: 400,
          details: expect.stringContaining('expectedRemainderMinor'),
        })
      }
      const zero = await customer.confirm(orderId, {
        ...shown,
        pass: { passId: orderId, expectedUses: 0 },
        expectedRemainderMinor: 0,
      })
      expect(zero.status).toBe(400)
    })

    it('the payment route takes no tender yet (V9)', async () => {
      const { orderId } = await customer.hold([{ n: 2 }])
      const res = await request(app.getHttpServer())
        .post(jih(`/bookings/orders/${orderId}/pay`))
        .set(getAuthHeader('test-customer'))
        .send({
          addOns: [],
          channel: 'all',
          expectedFingerprint: 'a'.repeat(64),
          acceptTermsVersion: null,
          voucherCode: 'KOD',
          pass: { passId: orderId, expectedUses: 1 },
          expectedRemainderMinor: 0,
        })
      expect(res.status).toBe(400)
      for (const field of ['voucherCode', 'pass', 'expectedRemainderMinor'])
        expect(res.body.details).toContain(`property ${field} should not exist`)
    })
  })

  describe('a pass', () => {
    it('E2: covers a court whole, settles it and earns the value of the use', async () => {
      const passId = await f.passOf(await f.mix8(), CUSTOMER)
      const priced = (await customer.price([{ n: 2 }], { passId }).expect(200)).body
      expect(priced).toMatchObject({
        totalMinor: COURT_MINOR,
        remainderMinor: 0,
        pass: {
          passId,
          name: 'Mix 8',
          usesGranted: 5,
          remaining: 5,
          reservedUses: 0,
          usesNeeded: 1,
          coveredMinor: COURT_MINOR,
          remainderMinor: 0,
        },
        voucher: null,
        checkout: { remainderMethods: ['none'], payLaterReason: null },
      })
      expect(priced.checkout.passOffers.map((offer: { passId: string }) => offer.passId)).toEqual([passId])

      const { bookingIds, res } = await customer.checkout([{ n: 2 }], { passId }, 'none')
      expect({ status: res.status, body: res.status === 200 ? null : res.body }).toEqual({ status: 200, body: null })
      const [id = ''] = bookingIds
      expect(res.body.bookings[0]).toMatchObject({
        status: 'confirmed_paid',
        passUse: { passName: 'Mix 8', uses: 1 },
        voucherMinor: 0,
        payment: { state: 'paid', settledMinor: COURT_MINOR, outstandingMinor: 0 },
      })
      expect(await booking(id)).toMatchObject({ status: 'confirmed_paid', payLater: false })
      expect(await entriesOf(id)).toEqual(
        ['pass_settlement order -22000', 'pass_settlement pass 22500', 'pass_settlement revenue -500'].sort((a, b) =>
          a.localeCompare(b),
        ),
      )
      expect(await usesOf(id)).toEqual([{ delta: -1, kind: 'booking', actorKind: 'customer' }])
      expect(await remainingOn(passId)).toBe(4)
      // The order owes nothing, and the customer is not left with a debt.
      const owed = await f.onJih((tx) =>
        tx.ledgerEntry.aggregate({
          where: { bookingId: id, account: { kind: 'order' } },
          _sum: { amountMinor: true },
        }),
      )
      expect(owed._sum.amountMinor).toBe(0n)
    })

    it('E4: a long court draws by the rule, and its add-on stays for the remainder (E6)', async () => {
      const passId = await f.passOf(await f.mix8(), CUSTOMER)
      const { bookingIds, priced, res } = await customer.checkout([{ n: 2, minutes: 90 }], { passId }, 'none')
      expect(priced.pass).toMatchObject({ usesNeeded: 2, remainderMinor: 0 })
      expect(res.status).toBe(200)
      expect(res.body.bookings[0].passUse).toEqual({ passName: 'Mix 8', uses: 2 })
      expect(await remainingOn(passId)).toBe(3)
      expect(await entriesOf(bookingIds[0] ?? '')).toContain('pass_settlement pass 45000')
    })

    it('E5: two courts and one use: the first is covered, the second owes at the desk, unpaid with its amount', async () => {
      const passId = await f.passOf(await f.mix8(), CUSTOMER)
      const allowanceId = await allowanceOf(passId)
      await f.onJih((tx) =>
        tx.passUse.create({
          data: {
            centreId: JIH,
            allowanceId,
            actorKind: 'system',
            kind: 'adjustment',
            delta: -4,
            reason: 'recording_error',
          },
        }),
      )
      const { bookingIds, priced, res } = await customer.checkout([{ n: 2 }, { n: 3 }], { passId }, 'pay_later')
      expect(priced).toMatchObject({
        totalMinor: 2 * COURT_MINOR,
        remainderMinor: COURT_MINOR,
        pass: { usesNeeded: 1, coveredMinor: COURT_MINOR, remainderMinor: COURT_MINOR, remaining: 1 },
        checkout: { remainderMethods: expect.arrayContaining(['pay_later']) },
      })
      expect({ status: res.status, body: res.status === 200 ? null : res.body }).toEqual({ status: 200, body: null })
      expect(res.body.bookings.map((row: { status: string }) => row.status)).toEqual([
        'confirmed_paid',
        'confirmed_unpaid',
      ])
      expect(res.body.bookings.map((row: { passUse: unknown }) => row.passUse)).toEqual([
        { passName: 'Mix 8', uses: 1 },
        null,
      ])
      const views = []
      for (const bookingId of bookingIds) {
        const view = await request(app.getHttpServer())
          .post(jih(`${CHECK_INS}/lookup`))
          .set(getAuthHeader('test-reception'))
          .send({ bookingId })
        expect(view.status).toBe(200)
        views.push(view.body)
      }
      // Check-in: a covered court needs nothing of the desk; the rest is the ordinary `unpaid`, for its own amount.
      expect(views[0]).toMatchObject({ needsCheckIn: false, reasons: [], passUse: { passName: 'Mix 8', uses: 1 } })
      expect(views[1]).toMatchObject({
        needsCheckIn: true,
        passUse: null,
        reasons: [{ kind: 'unpaid', amountMinor: COURT_MINOR }],
      })
    })

    it('a shorter later court fits when the first does not', async () => {
      const passId = await f.passOf(await f.mix8(), CUSTOMER)
      const allowanceId = await allowanceOf(passId)
      await f.onJih((tx) =>
        tx.passUse.create({
          data: {
            centreId: JIH,
            allowanceId,
            actorKind: 'system',
            kind: 'adjustment',
            delta: -4,
            reason: 'recording_error',
          },
        }),
      )
      const priced = await customer.price([{ n: 2, minutes: 90 }, { n: 3 }], { passId }).expect(200)
      expect(priced.body.pass.courts.map((court: { uses: number }) => court.uses)).toEqual([1])
    })

    it('E18: the use that empties the pass takes what is left on its account, to the haléř', async () => {
      const product = await f.mix8({ priceMinor: 10_000 })
      const passId = await f.passOf(product, CUSTOMER)
      const allowanceId = await allowanceOf(passId)
      await f.onJih(async (tx) => {
        await tx.passUse.create({
          data: {
            centreId: JIH,
            allowanceId,
            actorKind: 'system',
            kind: 'adjustment',
            delta: -4,
            reason: 'recording_error',
          },
        })
        const other = await tx.passAllowance.findFirstOrThrow({
          where: { passId, activityId: CATALOGUE_IDS.activities.tenis },
          select: { id: true },
        })
        await tx.passUse.create({
          data: {
            centreId: JIH,
            allowanceId: other.id,
            actorKind: 'system',
            kind: 'adjustment',
            delta: -3,
            reason: 'recording_error',
          },
        })
      })
      const { bookingIds, res } = await customer.checkout([{ n: 2 }], { passId }, 'none')
      expect(res.status).toBe(200)
      expect(await entriesOf(bookingIds[0] ?? '')).toContain('pass_settlement pass 10000')
      const left = await f.onJih((tx) =>
        tx.ledgerEntry.aggregate({ where: { account: { passId } }, _sum: { amountMinor: true } }),
      )
      expect(left._sum.amountMinor).toBe(0n)
    })

    it('a prepay customer whose pass covers everything can hold and finish', async () => {
      const passId = await f.passOf(await f.mix8(), WATCH)
      const { res } = await prepaid.checkout([{ n: 4 }], { passId }, 'none')
      expect({ status: res.status, body: res.status === 200 ? null : res.body }).toEqual({ status: 200, body: null })
      expect(res.body.bookings[0].status).toBe('confirmed_paid')
    })

    it('Review Focus 10: a merged duplicate’s pass works for the survivor', async () => {
      const duplicate = await f.onJih((tx) => deskProfile(tx, { firstName: 'D', lastName: 'D', phoneE164: null }))
      const passId = await f.passOf(await f.mix8(), duplicate)
      await f.onJih((tx) =>
        tx.customerProfile.update({
          where: { id: duplicate },
          data: { mergedIntoId: CUSTOMER, mergedAt: new Date(NOW) },
        }),
      )
      const priced = await customer.price([{ n: 2 }], { passId }).expect(200)
      expect(priced.body.pass.passId).toBe(passId)
      const { res } = await customer.checkout([{ n: 2 }], { passId }, 'none')
      expect(res.status).toBe(200)
      expect(await remainingOn(passId)).toBe(4)
    })

    it('refuses another customer’s, a voided, one with too few uses, as one answer', async () => {
      const passOfWatch = await f.passOf(await f.mix8(), WATCH)
      const voided = await f.passOf(await f.mix8(), CUSTOMER, { voidedAt: new Date(NOW) })
      const empty = await f.passOf(await f.mix8(), CUSTOMER)
      const allowanceId = await allowanceOf(empty)
      await f.onJih((tx) =>
        tx.passUse.create({
          data: {
            centreId: JIH,
            allowanceId,
            actorKind: 'system',
            kind: 'adjustment',
            delta: -5,
            reason: 'recording_error',
          },
        }),
      )
      for (const passId of [passOfWatch, voided, empty]) {
        const res = await customer.price([{ n: 2 }], { passId })
        expect({ status: res.status, body: res.body }).toEqual({ status: 409, body: NOT_APPLICABLE })
      }
    })

    it('§2.2: valid on the date of play, not on today', async () => {
      const today = await f.passOf(await f.mix8(), CUSTOMER, { validUntil: new Date('2026-11-10') })
      const later = await f.passOf(await f.mix8(), CUSTOMER, { validFrom: new Date(D), validUntil: new Date(D) })
      const res = await customer.price([{ n: 2 }]).expect(200)
      const offered = res.body.checkout.passOffers.map((offer: { passId: string }) => offer.passId)
      expect(offered).toContain(later)
      expect(offered).not.toContain(today)
      const refusedAnswer = await customer.price([{ n: 2 }], { passId: today })
      expect(refusedAnswer.body).toEqual(NOT_APPLICABLE)
    })

    it('the activity’s switch off: not offered, refused', async () => {
      const passId = await f.passOf(await f.mix8(), CUSTOMER)
      await f.onJih((tx) =>
        tx.activity.update({ where: { id: SQUASH }, data: { paymentMethods: ['gateway', 'voucher'] } }),
      )
      try {
        const res = await customer.price([{ n: 2 }]).expect(200)
        expect(res.body.checkout.passOffers).toEqual([])
        expect((await customer.price([{ n: 2 }], { passId })).body).toEqual(NOT_APPLICABLE)
      } finally {
        await f.onJih((tx) =>
          tx.activity.update({
            where: { id: SQUASH },
            data: { paymentMethods: ['gateway', 'credit', 'pass', 'voucher'] },
          }),
        )
      }
    })

    it('§2.5, §4.1: refused with a discount code and with cards', async () => {
      const passId = await f.passOf(await f.mix8(), CUSTOMER)
      const { code } = await createCode(app, { kind: 'percent', value: 2000 })
      const withCode = await customer.price([{ n: 2 }], { passId, discountCode: code })
      expect(withCode.body).toEqual(refused('DISCOUNT_NOT_WITH_PASS', 'A discount code cannot be used with a pass.'))
      const withCards = await customer.price([{ n: 2 }], {
        passId,
        benefitCards: { providerId: await multiSport(30), cards: 1 },
      })
      expect(withCards.body).toEqual(NOT_APPLICABLE)
    })
  })

  describe('a voucher', () => {
    it('credit draws what the voucher leaves, and the parts follow in display order (credit design §2.4)', async () => {
      const code = nextCode()
      await f.voucherOf(await f.voucher({ priceMinor: 30_000, voucherValueMinor: 30_000 }), CUSTOMER, code)
      await f.onJih((tx) => plantCredit(tx, CUSTOMER, 14_000, new Date(NOW)))
      const courts = [{ n: 2 }, { n: 3 }]
      const priced = (await customer.price(courts, { voucherCode: code }).expect(200)).body
      expect(priced).toMatchObject({
        remainderMinor: 2 * COURT_MINOR - 30_000,
        voucher: { amountMinor: 30_000 },
        checkout: { remainderMethods: ['credit', 'pay_later'] },
      })
      expect(priced.checkout.credit).toMatchObject({ balanceMinor: 14_000, drawMinor: 14_000 })
      const { orderId, bookingIds } = await customer.hold(courts)
      const res = await customer.confirm(orderId, {
        voucherCode: code,
        remainder: 'credit',
        expectedFingerprint: priced.fingerprint,
        expectedRemainderMinor: priced.remainderMinor,
        credit: { expectedMinor: 14_000 },
      })
      expect({ status: res.status, body: res.status === 200 ? null : res.body }).toEqual({ status: 200, body: null })
      for (const id of bookingIds) expect((await booking(id)).status).toBe('confirmed_paid')
      const parts = await f.onJih((tx) =>
        tx.payment.findMany({
          where: { parts: { some: { orderId } } },
          select: {
            tender: true,
            parts: { select: { bookingId: true, amountMinor: true }, orderBy: { id: 'asc' } },
            documents: { select: { kind: true } },
          },
          orderBy: { tender: 'asc' },
        }),
      )
      expect(parts).toEqual(
        expect.arrayContaining([
          {
            tender: 'voucher',
            parts: [
              { bookingId: bookingIds[0], amountMinor: COURT_MINOR },
              { bookingId: bookingIds[1], amountMinor: 8_000 },
            ],
            documents: [{ kind: 'receipt' }],
          },
          {
            tender: 'credit',
            parts: [{ bookingId: bookingIds[1], amountMinor: 14_000 }],
            documents: [{ kind: 'receipt' }],
          },
        ]),
      )
      expect(await f.onJih((tx) => creditBalance(tx, CUSTOMER))).toBe(0)
    })

    it('E11: pays through a `Payment` with a receipt, no mail, on "Moje platby"', async () => {
      const code = nextCode()
      const voucherId = await f.voucherOf(await f.voucher(), CUSTOMER, code)
      const priced = (await customer.price([{ n: 2 }], { voucherCode: code }).expect(200)).body
      expect(priced).toMatchObject({
        remainderMinor: 0,
        pass: null,
        voucher: {
          last4: code.slice(-4),
          availableMinor: 100_000,
          reservedMinor: 0,
          amountMinor: COURT_MINOR,
          remainingAfterMinor: 78_000,
        },
        checkout: { remainderMethods: ['none'], voucherAccepted: true },
      })
      const { bookingIds, res } = await customer.checkout([{ n: 2 }], { voucherCode: code }, 'none')
      expect({ status: res.status, body: res.status === 200 ? null : res.body }).toEqual({ status: 200, body: null })
      const [id = ''] = bookingIds
      expect(res.body.bookings[0]).toMatchObject({ status: 'confirmed_paid', voucherMinor: COURT_MINOR, passUse: null })
      expect(await voucherLeft(voucherId)).toBe(78_000)
      expect(await entriesOf(id)).toEqual(
        ['voucher_redeem gift_voucher 22000', 'voucher_redeem order -22000'].sort((a, b) => a.localeCompare(b)),
      )
      const payment = await f.onJih((tx) =>
        tx.payment.findFirstOrThrow({
          where: { tender: 'voucher', giftVoucherId: voucherId },
          select: {
            id: true,
            status: true,
            amountMinor: true,
            customerProfileId: true,
            checkoutSnapshot: true,
            parts: { select: { bookingId: true, amountMinor: true } },
            documents: { select: { kind: true } },
          },
        }),
      )
      expect(payment).toMatchObject({
        status: 'paid',
        amountMinor: COURT_MINOR,
        customerProfileId: CUSTOMER,
        checkoutSnapshot: null,
        parts: [{ bookingId: id, amountMinor: COURT_MINOR }],
        documents: [{ kind: 'receipt' }],
      })
      const mine = await request(app.getHttpServer())
        .get(jih('/me/payments'))
        .set(getAuthHeader('test-customer'))
        .expect(200)
      expect(mine.body.data.map((row: { id: string }) => row.id)).toContain(payment.id)
      // No code anywhere it was not asked for: the answers carry figures and its last four.
      expect(JSON.stringify(res.body)).not.toContain(code)
      expect(JSON.stringify(priced)).not.toContain(code)
    })

    it('E12’s desk half: it takes what it has, and the rest stays for pay later, across two courts in order', async () => {
      const code = nextCode()
      const voucherId = await f.voucherOf(
        await f.voucher({ priceMinor: 30_000, voucherValueMinor: 30_000 }),
        CUSTOMER,
        code,
      )
      const { bookingIds, priced, res } = await customer.checkout(
        [{ n: 2 }, { n: 3 }],
        { voucherCode: code },
        'pay_later',
      )
      expect(priced).toMatchObject({
        remainderMinor: 14_000,
        voucher: { amountMinor: 30_000, remainingAfterMinor: 0 },
      })
      expect(res.status).toBe(200)
      expect(
        res.body.bookings.map((row: { status: string; voucherMinor: number }) => [row.status, row.voucherMinor]),
      ).toEqual([
        ['confirmed_paid', COURT_MINOR],
        ['confirmed_unpaid', 8_000],
      ])
      expect(await voucherLeft(voucherId)).toBe(0)
      const [first = '', second = ''] = bookingIds
      expect(await booking(first)).toMatchObject({ payLater: true })
      expect(await booking(second)).toMatchObject({ payLater: true })
    })

    it('a pass on the first court, a voucher on what it leaves', async () => {
      const passId = await f.passOf(await f.mix8(), CUSTOMER)
      const allowanceId = await allowanceOf(passId)
      await f.onJih((tx) =>
        tx.passUse.create({
          data: {
            centreId: JIH,
            allowanceId,
            actorKind: 'system',
            kind: 'adjustment',
            delta: -4,
            reason: 'recording_error',
          },
        }),
      )
      const code = nextCode()
      const voucherId = await f.voucherOf(await f.voucher(), CUSTOMER, code)
      const { priced, res } = await customer.checkout([{ n: 2 }, { n: 3 }], { passId, voucherCode: code }, 'none')
      expect(priced).toMatchObject({
        remainderMinor: 0,
        pass: { coveredMinor: COURT_MINOR },
        voucher: { amountMinor: COURT_MINOR },
      })
      expect(res.status).toBe(200)
      expect(
        res.body.bookings.map((row: { status: string; voucherMinor: number }) => [row.status, row.voucherMinor]),
      ).toEqual([
        ['confirmed_paid', 0],
        ['confirmed_paid', COURT_MINOR],
      ])
      expect(await voucherLeft(voucherId)).toBe(78_000)
    })

    it('Review Focus 13: cards leaving nothing stay pay later, benefit_card; a voucher takes what cards leave', async () => {
      const providerId = await multiSport(30)
      const benefitCards = { providerId, cards: 2 }
      const covered = await customer.price([{ n: 2 }], { benefitCards }).expect(200)
      expect(covered.body.checkout).toMatchObject({ remainderMethods: ['pay_later'], payLaterReason: 'benefit_card' })
      const code = nextCode()
      const voucherId = await f.voucherOf(await f.voucher(), CUSTOMER, code)
      const one = { providerId, cards: 1 }
      const partly = (await customer.price([{ n: 3 }], { benefitCards: one }).expect(200)).body
      expect(partly.benefit.remainderMinor).toBeGreaterThan(0)
      const { res, priced } = await customer.checkout([{ n: 3 }], { benefitCards: one, voucherCode: code }, 'pay_later')
      expect(priced).toMatchObject({
        remainderMinor: 0,
        voucher: { amountMinor: partly.benefit.remainderMinor },
        checkout: { remainderMethods: ['pay_later'], payLaterReason: 'benefit_card' },
      })
      expect({ status: res.status, body: res.status === 200 ? null : res.body }).toEqual({ status: 200, body: null })
      expect(res.body.bookings[0]).toMatchObject({
        status: 'confirmed_unpaid',
        voucherMinor: partly.benefit.remainderMinor,
      })
      expect(await voucherLeft(voucherId)).toBe(100_000 - partly.benefit.remainderMinor)
    })

    it('a discount first, then the voucher on the discounted price', async () => {
      const code = nextCode()
      await f.voucherOf(await f.voucher(), CUSTOMER, code)
      const { code: discountCode } = await createCode(app, { kind: 'percent', value: 5000 })
      const { res, priced } = await customer.checkout([{ n: 2 }], { discountCode, voucherCode: code }, 'none')
      expect(priced).toMatchObject({ totalMinor: 11_000, voucher: { amountMinor: 11_000 }, remainderMinor: 0 })
      expect(res.status).toBe(200)
    })

    it('refuses by the gate: wrong counts, a discount code in its field does not, and nothing stays of the refusal', async () => {
      const attempts = () => f.onJih((tx) => tx.codeAttempt.count({ where: { centreId: JIH } }))
      const wrong = await customer.price([{ n: 2 }], { voucherCode: 'NEEXISTUJE-1' })
      expect(wrong.body).toEqual(refused('CODE_NOT_VALID', 'This code is not valid.'))
      expect(await attempts()).toBe(1)
      const priced = (await customer.price([{ n: 2 }]).expect(200)).body
      const { orderId, bookingIds } = await customer.hold([{ n: 2 }])
      const refusal = await customer.confirm(orderId, {
        remainder: 'none',
        expectedFingerprint: priced.fingerprint,
        expectedRemainderMinor: 0,
        voucherCode: 'NEEXISTUJE-2',
      })
      expect(refusal.body).toEqual(refused('CODE_NOT_VALID', 'This code is not valid.'))
      // The failure survives the refusal's rollback (Review Focus 1), and the order is still held.
      expect(await attempts()).toBe(2)
      expect(await booking(bookingIds[0] ?? '')).toMatchObject({ status: 'held' })
      const { code } = await createCode(app, { kind: 'percent', value: 2000 })
      const swapped = await customer.price([{ n: 2 }], { voucherCode: code })
      expect(swapped.body).toEqual(refused('CODE_NOT_VALID', 'This code is not valid.'))
      expect(await attempts()).toBe(2)
    })

    it('an activity that takes no voucher, and a centre with no company for its receipt', async () => {
      const code = nextCode()
      await f.voucherOf(await f.voucher(), CUSTOMER, code)
      const unavailable = refused('PAYMENT_METHOD_UNAVAILABLE', 'A voucher cannot pay for this booking.')
      await f.onJih((tx) =>
        tx.activity.update({ where: { id: SQUASH }, data: { paymentMethods: ['gateway', 'pass'] } }),
      )
      try {
        const res = await customer.price([{ n: 2 }], { voucherCode: code })
        expect(res.body).toEqual(unavailable)
        expect((await customer.price([{ n: 2 }]).expect(200)).body.checkout.voucherAccepted).toBe(false)
      } finally {
        await f.onJih((tx) =>
          tx.activity.update({
            where: { id: SQUASH },
            data: { paymentMethods: ['gateway', 'credit', 'pass', 'voucher'] },
          }),
        )
      }
      await f.onJih((tx) => tx.centreCompany.update({ where: { centreId: JIH }, data: { ico: null } }))
      try {
        expect((await customer.price([{ n: 2 }], { voucherCode: code })).body).toEqual(unavailable)
      } finally {
        await f.completeCompany()
      }
    })
  })

  describe('the order and the method', () => {
    it('`none` only at 0; a prepay customer’s partial voucher has no method', async () => {
      const code = nextCode()
      await f.voucherOf(await f.voucher({ priceMinor: 10_000, voucherValueMinor: 10_000 }), WATCH, code)
      const { res, priced } = await prepaid.checkout([{ n: 4 }], { voucherCode: code }, 'none')
      expect(priced.remainderMinor).toBeGreaterThan(0)
      expect(priced.checkout.remainderMethods).toEqual([])
      expect(res.body).toEqual(
        refused('PAYMENT_METHOD_UNAVAILABLE', 'This payment method is not available for this booking.'),
      )
      const plain = (await customer.price([{ n: 2 }]).expect(200)).body
      const { orderId } = await customer.hold([{ n: 2 }])
      const none = await customer.confirm(orderId, { remainder: 'none', expectedFingerprint: plain.fingerprint })
      expect(none.body.code).toBe('PAYMENT_METHOD_UNAVAILABLE')
    })

    it('a hold opens for a prepay customer on the activity’s voucher, and is closed without either', async () => {
      const hold = () => prepaid.hold([{ n: 4 }])
      await hold()
      await f.onJih(freeTheCourts)
      await f.onJih((tx) => tx.activity.update({ where: { id: SQUASH }, data: { paymentMethods: ['gateway'] } }))
      try {
        const res = await request(app.getHttpServer())
          .post(jih('/bookings'))
          .set(getAuthHeader('test-customer-watch'))
          .send({
            activityId: SQUASH,
            resourceIds: [`ca7a0000-0000-4000-8000-000000020004`],
            startsAt: '2026-11-12T09:00:00.000Z',
            minutes: 60,
          })
        expect({ status: res.status, code: res.body.code }).toEqual({ status: 409, code: 'ONLINE_PAYMENT_UNAVAILABLE' })
      } finally {
        await f.onJih((tx) =>
          tx.activity.update({
            where: { id: SQUASH },
            data: { paymentMethods: ['gateway', 'credit', 'pass', 'voucher'] },
          }),
        )
      }
    })

    it('TENDERS_CHANGED: another remainder or another draw than was shown refuses, with the figure', async () => {
      const code = nextCode()
      const voucherId = await f.voucherOf(
        await f.voucher({ priceMinor: 30_000, voucherValueMinor: 30_000 }),
        CUSTOMER,
        code,
      )
      const priced = (await customer.price([{ n: 2 }], { voucherCode: code }).expect(200)).body
      const { orderId } = await customer.hold([{ n: 2 }])
      await f.plantReservation(WATCH, { voucherId, voucherMinor: 15_000 })
      const res = await customer.confirm(orderId, {
        remainder: 'none',
        expectedFingerprint: priced.fingerprint,
        expectedRemainderMinor: priced.remainderMinor,
        voucherCode: code,
      })
      expect(res.body).toEqual(refused('TENDERS_CHANGED', 'The amounts have changed since they were shown.', ['7000']))

      await f.onJih(freeTheCourts)
      const passId = await f.passOf(await f.mix8(), CUSTOMER)
      const shown = (await customer.price([{ n: 2 }], { passId }).expect(200)).body
      const held = await customer.hold([{ n: 2 }])
      const stale = await customer.confirm(held.orderId, {
        remainder: 'none',
        expectedFingerprint: shown.fingerprint,
        expectedRemainderMinor: 0,
        pass: { passId, expectedUses: 2 },
      })
      expect(stale.body).toEqual(refused('TENDERS_CHANGED', 'The amounts have changed since they were shown.', ['0']))
    })

    it('without tenders nothing changes: pay later stays unpaid, with no pass or voucher on the answer', async () => {
      const { res, priced } = await customer.checkout([{ n: 2 }], {}, 'pay_later')
      expect(priced).toMatchObject({ remainderMinor: COURT_MINOR, pass: null, voucher: null })
      expect(res.body.bookings[0]).toMatchObject({ status: 'confirmed_unpaid', passUse: null, voucherMinor: 0 })
    })

    it('a covered booking needs nothing at check-in under when_needed', async () => {
      await f.onJih((tx) => setCheckInMode(tx, 'when_needed'))
      const passId = await f.passOf(await f.mix8(), CUSTOMER)
      const { bookingIds, res } = await customer.checkout([{ n: 2 }], { passId }, 'none')
      expect(res.status).toBe(200)
      const view = await request(app.getHttpServer())
        .post(jih(`${CHECK_INS}/lookup`))
        .set(getAuthHeader('test-reception'))
        .send({ bookingId: bookingIds[0] })
        .expect(200)
      expect(view.body).toMatchObject({ needsCheckIn: false, reasons: [], status: 'confirmed_paid' })
    })

    it('the desk’s panel and hover show the pass', async () => {
      const passId = await f.passOf(await f.mix8(), CUSTOMER)
      const { bookingIds } = await customer.checkout([{ n: 2 }], { passId }, 'none')
      const staff = getAuthHeader('test-reception')
      const panel = await request(app.getHttpServer())
        .get(jih(`/reception/bookings/${String(bookingIds[0])}`))
        .set(staff)
        .expect(200)
      expect(panel.body.passUse).toEqual({ passName: 'Mix 8', uses: 1 })
      const hover = await request(app.getHttpServer())
        .get(jih(`/reception/bookings/${String(bookingIds[0])}/summary`))
        .set(staff)
        .expect(200)
      expect(hover.body.passUse).toEqual({ passName: 'Mix 8', uses: 1 })
      const list = await request(app.getHttpServer())
        .get(jih('/me/bookings?scope=upcoming'))
        .set(getAuthHeader('test-customer'))
        .expect(200)
      expect(list.body.data[0].passUse).toEqual({ passName: 'Mix 8', uses: 1 })
    })
  })

  describe('Review Focus 3: a live payment’s reservation', () => {
    const check = (code: string) =>
      request(app.getHttpServer())
        .post(jih(`/${CODES_PATH}/${CHECK_PATH}`))
        .set(getAuthHeader('test-customer'))
        .send({ code, activityId: SQUASH })

    it('lowers a voucher everywhere it is read, and stops counting when the payment stops being live', async () => {
      const code = nextCode()
      const voucherId = await f.voucherOf(
        await f.voucher({ priceMinor: 30_000, voucherValueMinor: 30_000 }),
        CUSTOMER,
        code,
      )
      const price = async () => (await customer.price([{ n: 2 }], { voucherCode: code })).body
      const live = await f.plantReservation(WATCH, { voucherId, voucherMinor: 20_000 })
      expect((await price()).voucher).toMatchObject({
        availableMinor: 10_000,
        reservedMinor: 20_000,
        amountMinor: 10_000,
      })

      await f.onJih((tx) => tx.payment.update({ where: { id: live.id }, data: { status: 'failed' } }))
      expect((await price()).voucher).toMatchObject({ availableMinor: 30_000, reservedMinor: 0 })

      const old = new Date(new Date(NOW).getTime() - 9 * 24 * 60 * 60 * 1000)
      await f.plantReservation(WATCH, { voucherId, voucherMinor: 30_000 }, { createdAt: old })
      expect((await price()).voucher).toMatchObject({ availableMinor: 30_000 })

      // All of it held: the gate reads it as empty, on both the check and the price.
      await f.plantReservation(WATCH, { voucherId, voucherMinor: 30_000 })
      expect((await check(code).expect(200)).body).toMatchObject({ kind: 'voucher', reason: 'empty' })
      expect(await price()).toEqual(refused('VOUCHER_EMPTY', 'This voucher has nothing left.'))
    })

    it('lowers a pass’s uses in the offers and the coverage', async () => {
      const passId = await f.passOf(await f.mix8(), CUSTOMER)
      const allowanceId = await allowanceOf(passId)
      await f.plantReservation(CUSTOMER, { allowanceId, uses: 4 })
      const priced = (await customer.price([{ n: 2 }, { n: 3 }], { passId }).expect(200)).body
      expect(priced.pass).toMatchObject({ remaining: 1, reservedUses: 4, usesNeeded: 1 })
      expect(priced.checkout.passOffers.find((offer: { passId: string }) => offer.passId === passId)).toMatchObject({
        remaining: 1,
        reservedUses: 4,
      })
      await f.plantReservation(CUSTOMER, { allowanceId, uses: 1 })
      expect((await customer.price([{ n: 2 }], { passId })).body).toEqual(NOT_APPLICABLE)
    })
  })

  it('leaves the discount code path as it was', async () => {
    const { code } = await createCode(app, { kind: 'percent', value: 2000 })
    const flow = checkoutOf(app)
    const priced = await flow.price([2], code).expect(200)
    const { orderId } = await flow.hold([2])
    const res = await flow.confirm(orderId, priced.body.fingerprint, code, priced.body.remainderMinor)
    expect(res.status).toBe(200)
  })
})
