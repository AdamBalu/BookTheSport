import { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { CATALOGUE_IDS } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import {
  BOOKING_PATH,
  CANCEL_PATH,
  MOVE_PATH,
  MOVE_PREVIEW_PATH,
  MY_BOOKINGS_PATH,
  PRICE_PATH,
} from '../../src/booking/config'
import type { Quote } from '../../src/pricing/engine/pricing.types'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { CHECK_PATH, CODES_PATH } from '../../src/products/config'
import { linesFromQuote, reversalOf, TOTAL_LINE_KINDS } from '../../src/sales/orders/order-lines'
import { getAuthHeader } from '../utils/auth.utils'
import { jihAt } from '../utils/booking.utils'
import { inCentre, OwnerTx } from '../utils/centre.utils'
import { freezeDate } from '../utils/clock.utils'
import { bookingSpecApp, court, freeTheCourts, JIH, JIH_TIERS, setJihTiers } from '../utils/my-bookings.utils'
import { expectOptionalSignIn, expectSignedIn } from '../utils/security.utils'
import { AT_10, checkoutOf, createCode, D, jih, NOW, TODAY } from './code-fixtures'

const SQUASH = CATALOGUE_IDS.activities.squash
const CUSTOMER = PEOPLE_IDS.jihCustomer
const COURT_TIME = 22_000
const RECEPTION_BOOKINGS = '/reception/bookings'
const refused = (code: string, message: string) => ({ statusCode: 409, code, message })

/** Passes design §2.5, §14, plan V3: a code changes the price, is settled like any other price, and survives a move. */
describe('Discount codes at checkout', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let checkout: ReturnType<typeof checkoutOf>

  const onJih = <T>(fn: (tx: OwnerTx) => Promise<T>): Promise<T> => inCentre(db, JIH, fn)
  const percent = (value = 2000, extra: object = {}) => createCode(app, { kind: 'percent', value, ...extra })
  const amount = (value: number, extra: object = {}) => createCode(app, { kind: 'amount', value, ...extra })

  /** Price, hold and confirm with the code; the order. */
  const bookWith = async (code: string, courts: readonly number[] = [2]) => {
    const priced = await checkout.price(courts, code).expect(200)
    const held = await checkout.hold(courts)
    const res = await checkout.confirm(held.orderId, priced.body.fingerprint, code, priced.body.remainderMinor)
    expect({ status: res.status, body: res.status === 200 ? null : res.body }).toEqual({ status: 200, body: null })
    return { ...held, totalMinor: priced.body.totalMinor as number }
  }
  const linesOf = (bookingId: string) =>
    onJih((tx) =>
      tx.orderLine.findMany({
        where: { bookingId },
        orderBy: { id: 'asc' },
        select: {
          kind: true,
          revision: true,
          amountMinor: true,
          unitPriceMinor: true,
          label: true,
          discountRuleId: true,
        },
      }),
    )

  beforeAll(async () => {
    ;({ app, db } = await bookingSpecApp())
    checkout = checkoutOf(app)
  })

  beforeEach(async () => {
    freezeDate(NOW)
    await onJih(async (tx) => {
      await freeTheCourts(tx)
      await tx.codeAttempt.deleteMany({ where: { centreId: JIH } })
    })
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  afterAll(async () => {
    await app.close()
  })

  describe('security', () => {
    it('keeps the price route open to a guest, and a guest’s code is a 401', async () => {
      const url = jih(`/${BOOKING_PATH}/${PRICE_PATH}`)
      await expectOptionalSignIn(app, 'post', url)
      const body = { activityId: SQUASH, resourceId: court(2), startsAt: AT_10, minutes: 60 }
      await request(app.getHttpServer()).post(url).send(body).expect(200)
      const res = await request(app.getHttpServer())
        .post(url)
        .send({ ...body, discountCode: 'JAKYKOLI' })
      expect({ status: res.status, body: res.body }).toEqual({
        status: 401,
        body: { statusCode: 401, code: 'UNAUTHORIZED', message: 'Sign in to use a code.' },
      })
    })

    it('/codes/check is signed in only', async () => {
      await expectSignedIn(app, 'post', jih(`/${CODES_PATH}/${CHECK_PATH}`))
    })

    it('refuses a client-sent amount by the whitelist, and an empty code', async () => {
      const res = await request(app.getHttpServer())
        .post(jih(`/${BOOKING_PATH}/${PRICE_PATH}`))
        .set(getAuthHeader('test-customer'))
        .send({
          activityId: SQUASH,
          resourceId: court(2),
          startsAt: AT_10,
          minutes: 60,
          discountCode: '',
          discountMinor: 100,
        })
      expect(res.status).toBe(400)
      expect(res.body.details).toEqual(
        expect.arrayContaining([
          'property discountMinor should not exist',
          'discountCode must be longer than or equal to 1 characters',
        ]),
      )
    })
  })

  describe('[POST] /booking/price', () => {
    it('takes a percent off the court time, half up, as one negative line at its VAT rate', async () => {
      const plain = await checkout.price([2]).expect(200)
      const { code, id } = await percent(3333)
      const res = await checkout.price([2], code).expect(200)
      const rule = await onJih((tx) => tx.discountCode.findUniqueOrThrow({ where: { id } }))

      // 22 000 × 33,33 % = 7 332,6.
      expect(res.body.discount).toEqual({ label: '33,33 %', amountMinor: 7333 })
      expect(res.body.totalMinor).toBe(COURT_TIME - 7333)
      expect(res.body.remainderMinor).toBe(COURT_TIME - 7333)
      expect(res.body.lines.at(-1)).toEqual({
        kind: 'discount',
        label: '33,33 %',
        addOnId: null,
        resourceId: court(2),
        quantity: 1,
        unitPriceMinor: -7333,
        amountMinor: -7333,
        vatRateBp: 2100,
        startsAt: null,
        endsAt: null,
      })
      expect(res.body.vat).toEqual([{ rateBp: 2100, grossMinor: COURT_TIME - 7333, vatMinor: 2546 }])
      expect(res.body.fingerprint).not.toBe(plain.body.fingerprint)
      expect(plain.body.discount).toBeNull()
      expect(plain.body.remainderMinor).toBe(COURT_TIME)
      expect(rule.discountRuleId).toBeTruthy()
    })

    it('a percent applies per court; an amount is one sum, in display order', async () => {
      const { code: tenPercent } = await percent(1000)
      const each = await checkout.price([2, 3], tenPercent).expect(200)
      expect(each.body.discount).toEqual({ label: '10 %', amountMinor: 4400 })
      expect(each.body.courts.map((c: { totalMinor: number }) => c.totalMinor)).toEqual([19_800, 19_800])

      const { code: threeHundred } = await amount(30_000)
      // Asked in the other order: the first court in display order still takes first.
      const res = await checkout.price([3, 2], threeHundred).expect(200)
      expect(res.body.discount).toEqual({ label: null, amountMinor: 30_000 })
      expect(res.body.totalMinor).toBe(2 * COURT_TIME - 30_000)
      expect(
        res.body.courts.map((c: { resourceId: string; totalMinor: number }) => [c.resourceId, c.totalMinor]),
      ).toEqual([
        [court(2), 0],
        [court(3), 14_000],
      ])
      const discounts = res.body.lines.filter((line: { kind: string }) => line.kind === 'discount')
      expect(discounts.map((line: { amountMinor: number }) => line.amountMinor)).toEqual([-22_000, -8000])
    })

    it('caps an amount at the court time, and leaves no line for a court with nothing left', async () => {
      const { code } = await amount(99_900)
      const res = await checkout.price([2], code).expect(200)
      expect(res.body.discount.amountMinor).toBe(COURT_TIME)
      expect(res.body.totalMinor).toBe(0)

      const { code: small } = await amount(1000)
      const two = await checkout.price([2, 3], small).expect(200)
      const kinds = two.body.courts.map((c: { lines: { kind: string }[] }) => c.lines.map((line) => line.kind))
      expect(kinds).toEqual([['court_time', 'discount'], ['court_time']])
    })

    it('counts validity in centre time: the last day holds until local midnight', async () => {
      const { code } = await percent(2000, { validTo: TODAY })
      await checkout.price([2], code).expect(200)
      jest.useRealTimers()
      // 22:59 UTC on the 10th is 23:59 at jih; 23:01 UTC is the 11th there, though still the 10th in UTC.
      freezeDate('2026-11-10T22:59:00.000Z')
      await checkout.price([2], code).expect(200)
      jest.useRealTimers()
      freezeDate('2026-11-10T23:01:00.000Z')
      const res = await checkout.price([2], code)
      expect({ status: res.status, body: res.body }).toEqual({
        status: 409,
        body: refused('CODE_EXPIRED', 'This code has expired.'),
      })
    })

    it('a code not started yet reads as not valid, and counts no failure', async () => {
      const { code } = await percent(2000, { validFrom: '2026-11-11' })
      const res = await checkout.price([2], code)
      expect({ status: res.status, body: res.body }).toEqual({
        status: 409,
        body: refused('CODE_NOT_VALID', 'This code is not valid.'),
      })
      expect(await onJih((tx) => tx.codeAttempt.count({ where: { centreId: JIH } }))).toBe(0)
    })

    it('refuses another activity’s code and an archived one, in any case of letters', async () => {
      const { code: tennis } = await percent(2000, { activityId: CATALOGUE_IDS.activities.tenis })
      const other = await checkout.price([2], tennis)
      expect(other.body).toEqual(refused('CODE_NOT_FOR_ACTIVITY', 'This code does not apply to this activity.'))

      const { code, id } = await percent(2000)
      await checkout.price([2], code.toLowerCase()).expect(200)
      await request(app.getHttpServer())
        .post(jih(`/discount-codes/${id}/archive`))
        .set(getAuthHeader('test-centre-admin'))
        .expect(200)
      const res = await checkout.price([2], code)
      expect(res.body).toEqual(refused('CODE_EXPIRED', 'This code has expired.'))
    })
  })

  describe('[POST] /bookings/orders/:orderId/confirm', () => {
    it('freezes one discount line, one redemption and a charge of the net; the total holds', async () => {
      const { code, id } = await percent(2000)
      const { orderId, bookingIds, totalMinor } = await bookWith(code)
      expect(totalMinor).toBe(17_600)
      const [bookingId] = bookingIds
      if (bookingId === undefined) throw new Error('A hold has a booking.')

      const lines = await linesOf(bookingId)
      expect(lines.map(({ kind, amountMinor }) => [kind, amountMinor])).toEqual([
        ['court_time', COURT_TIME],
        ['discount', -4400],
      ])
      const { discountRuleId } = await onJih((tx) => tx.discountCode.findUniqueOrThrow({ where: { id } }))
      expect(lines[1]).toMatchObject({ discountRuleId, label: '20 %' })

      const redemptions = await onJih((tx) =>
        tx.discountCodeRedemption.findMany({
          where: { discountCodeId: id },
          select: { orderId: true, customerProfileId: true },
        }),
      )
      expect(redemptions).toEqual([{ orderId, customerProfileId: CUSTOMER }])

      const part = await onJih((tx) => tx.orderDuePart.findFirstOrThrow({ where: { orderId } }))
      expect(part.amountMinor).toBe(17_600)
      const charge = await onJih((tx) =>
        tx.ledgerEntry.aggregate({
          where: { bookingId, amountMinor: { gt: 0 }, transaction: { kind: 'order_charge' } },
          _sum: { amountMinor: true },
        }),
      )
      expect(charge._sum.amountMinor).toBe(17_600n)

      const mine = await request(app.getHttpServer())
        .get(jih(`/${MY_BOOKINGS_PATH}/${bookingId}`))
        .set(getAuthHeader('test-customer'))
        .expect(200)
      expect(mine.body.totalMinor).toBe(17_600)
      expect(mine.body.lines.map((line: { kind: string }) => line.kind)).toEqual(['court_time', 'discount'])
    })

    it('splits an amount across two courts, on their own lines', async () => {
      const { code } = await amount(30_000)
      const { bookingIds, totalMinor } = await bookWith(code, [2, 3])
      expect(totalMinor).toBe(14_000)
      const all = await Promise.all(bookingIds.map(linesOf))
      expect(all.map((lines) => lines.at(-1)?.amountMinor)).toEqual([-22_000, -8000])
    })

    it('a code left out of a confirmation, or added to one, is a changed price', async () => {
      const { code } = await percent(2000)
      const withCode = await checkout.price([2], code).expect(200)
      const without = await checkout.price([2]).expect(200)
      const { orderId } = await checkout.hold([2])
      const dropped = await checkout.confirm(orderId, withCode.body.fingerprint)
      expect(dropped.body.code).toBe('PRICE_CHANGED')
      const added = await checkout.confirm(orderId, without.body.fingerprint, code)
      expect(added.body.code).toBe('PRICE_CHANGED')
      expect(await onJih((tx) => tx.discountCodeRedemption.count({ where: { orderId } }))).toBe(0)
    })

    it('stops at the use limit and at the limit per customer; a cancel gives no use back', async () => {
      const { code, id } = await percent(2000, { maxUsesPerCustomer: 1 })
      const { bookingIds } = await bookWith(code)
      await request(app.getHttpServer())
        .post(jih(`/${MY_BOOKINGS_PATH}/${bookingIds[0] ?? ''}/${CANCEL_PATH}`))
        .set(getAuthHeader('test-customer'))
        .send({ expectedFeeMinor: 0 })
        .expect(200)
      const again = await checkout.price([3], code)
      expect(again.body).toEqual(refused('CODE_USED_UP', 'This code has been used up.'))
      // Someone else may still use it.
      await checkoutOf(app, 'test-customer-watch').price([3], code).expect(200)
      expect(await onJih((tx) => tx.discountCodeRedemption.count({ where: { discountCodeId: id } }))).toBe(1)

      const { code: once } = await percent(2000, { maxUses: 1 })
      await bookWith(once, [4])
      const res = await checkoutOf(app, 'test-customer-watch').price([3], once)
      expect(res.body).toEqual(refused('CODE_USED_UP', 'This code has been used up.'))
    })

    it('a limited code’s redemption moves its version, as PATCH does (the race itself: test/pg/)', async () => {
      const { code, id } = await percent(2000, { maxUses: 5 })
      const priced = await checkout.price([2], code).expect(200)
      const { orderId } = await checkout.hold([2])
      const bump = await onJih((tx) => tx.discountCode.findUniqueOrThrow({ where: { id } }))
      expect(bump.version).toBe(0)
      await request(app.getHttpServer())
        .patch(jih(`/discount-codes/${id}`))
        .set(getAuthHeader('test-centre-admin'))
        .send({ maxUses: 4 })
        .expect(200)
      const res = await checkout.confirm(orderId, priced.body.fingerprint, code, priced.body.remainderMinor)
      expect(res.status).toBe(200)
      expect(await onJih((tx) => tx.discountCode.findUniqueOrThrow({ where: { id } }))).toMatchObject({ version: 2 })
    })

    it('a fully discounted booking confirms, owing nothing', async () => {
      const { code } = await percent(10_000)
      const { orderId, totalMinor } = await bookWith(code)
      expect(totalMinor).toBe(0)
      const part = await onJih((tx) => tx.orderDuePart.findFirstOrThrow({ where: { orderId } }))
      expect(part.amountMinor).toBe(0)
    })
  })

  describe('a late cancellation', () => {
    it('charges the fee on the net', async () => {
      await onJih((tx) => setJihTiers(tx, JIH_TIERS))
      const { code } = await percent(5000)
      const { bookingIds } = await bookWith(code)
      jest.useRealTimers()
      // An hour before the start: the 75 % tier, on 110, not on 220.
      freezeDate(jihAt(D, '09:00').toISOString())
      const res = await request(app.getHttpServer())
        .post(jih(`/${MY_BOOKINGS_PATH}/${bookingIds[0] ?? ''}/${CANCEL_PATH}`))
        .set(getAuthHeader('test-customer'))
        .send({ expectedFeeMinor: 8250 })
      expect({ status: res.status, body: res.status === 200 ? null : res.body }).toEqual({ status: 200, body: null })
      const fee = await onJih((tx) =>
        tx.orderLine.findFirstOrThrow({ where: { bookingId: bookingIds[0] ?? '', kind: 'cancellation_fee' } }),
      )
      expect(fee.amountMinor).toBe(8250)
    })
  })

  describe('a move at the desk', () => {
    const moveOf = (bookingId: string, resource: number, minutes = 60) => ({
      url: (route: string) => jih(`${RECEPTION_BOOKINGS}/${bookingId}/${route}`),
      target: { resourceId: court(resource), startsAt: AT_10, minutes },
    })
    const moved = async (bookingId: string, resource: number, minutes = 60) => {
      const { url, target } = moveOf(bookingId, resource, minutes)
      const staff = getAuthHeader('test-reception')
      const preview = await request(app.getHttpServer()).post(url(MOVE_PREVIEW_PATH)).set(staff).send(target)
      expect({ status: preview.status, body: preview.status === 200 ? null : preview.body }).toEqual({
        status: 200,
        body: null,
      })
      const { version } = await onJih((tx) => tx.booking.findUniqueOrThrow({ where: { id: bookingId } }))
      const res = await request(app.getHttpServer())
        .post(url(MOVE_PATH))
        .set(staff)
        .send({
          ...target,
          expectedFingerprint: preview.body.fingerprint,
          expectedVersion: version,
          ...(preview.body.refundMinor > 0 ? { refund: { target: 'credit', reason: 'other' } } : {}),
        })
      expect({ status: res.status, body: res.status === 200 ? null : res.body }).toEqual({ status: 200, body: null })
      return preview.body as { toTotalMinor: number; fromTotalMinor: number; lines: { kind: string }[] }
    }
    const totalOf = async (bookingId: string) => {
      const lines = await linesOf(bookingId)
      return lines.filter((l) => TOTAL_LINE_KINDS.includes(l.kind)).reduce((sum, l) => sum + l.amountMinor, 0)
    }

    it('keeps a percent, re-applied to the new court time, with a positive reversal of the old line', async () => {
      const { code } = await percent(2000)
      const { bookingIds, orderId } = await bookWith(code)
      const bookingId = bookingIds[0] ?? ''
      const preview = await moved(bookingId, 3, 120)
      // 440 for 120 minutes, less 20 %.
      expect(preview).toMatchObject({ fromTotalMinor: 17_600, toTotalMinor: 35_200 })
      expect(preview.lines.map((line) => line.kind)).toEqual(['court_time', 'discount'])
      const lines = await linesOf(bookingId)
      expect(lines.map(({ kind, revision, amountMinor }) => [kind, revision, amountMinor])).toEqual([
        ['court_time', 0, COURT_TIME],
        ['discount', 0, -4400],
        ['reversal', 1, -COURT_TIME],
        ['reversal', 1, 4400],
        ['court_time', 1, 44_000],
        ['discount', 1, -8800],
      ])
      expect(lines[3]?.discountRuleId).toBe(lines[1]?.discountRuleId)
      expect(await totalOf(bookingId)).toBe(35_200)
      const part = await onJih((tx) => tx.orderDuePart.findFirstOrThrow({ where: { orderId } }))
      expect(part.amountMinor).toBe(35_200)
    })

    it('keeps an amount’s absolute value, capped by the new court time', async () => {
      const { code } = await amount(5000)
      const { bookingIds } = await bookWith(code)
      const bookingId = bookingIds[0] ?? ''
      const longer = await moved(bookingId, 3, 120)
      expect(longer.toTotalMinor).toBe(44_000 - 5000)
      // Through the same rule again: what stands is the last line, not the rule's value.
      const { code: big } = await amount(100_000)
      const big1 = await bookWith(big, [4])
      const big2 = await moved(big1.bookingIds[0] ?? '', 5, 30)
      expect(big2.toTotalMinor).toBe(0)
    })

    it('keeps the discount after the rule expired or was archived', async () => {
      const { code, id } = await percent(2000, { validTo: TODAY })
      const { bookingIds } = await bookWith(code)
      await request(app.getHttpServer())
        .post(jih(`/discount-codes/${id}/archive`))
        .set(getAuthHeader('test-centre-admin'))
        .expect(200)
      jest.useRealTimers()
      freezeDate('2026-11-11T09:00:00.000Z')
      const preview = await moved(bookingIds[0] ?? '', 3)
      expect(preview.toTotalMinor).toBe(17_600)
    })

    it('a booking with no code moves as before', async () => {
      const { orderId, bookingIds } = await checkout.hold([2])
      const priced = await checkout.price([2]).expect(200)
      await checkout.confirm(orderId, priced.body.fingerprint).expect(200)
      const preview = await moved(bookingIds[0] ?? '', 3)
      expect(preview.lines.map((line) => line.kind)).toEqual(['court_time'])
    })
  })

  describe('the pure parts', () => {
    it('linesFromQuote maps every kind a quote line can have, and a discount’s reversal is positive', () => {
      const discount = {
        kind: 'discount',
        discountRuleId: 'rule',
        name: '20 %',
        unitPriceMinor: -100,
        amountMinor: -100,
        vatRateBp: 2100,
      } as const
      const quote = { lines: [discount], slots: [] } as unknown as Quote
      const [line] = linesFromQuote(quote, 'booking')
      if (!line) throw new Error('A line per quote line.')
      expect(line).toMatchObject({ kind: 'discount', bookingId: 'booking', discountRuleId: 'rule', quantity: 1 })
      expect(reversalOf(line)).toMatchObject({ kind: 'reversal', amountMinor: 100, unitPriceMinor: 100 })
    })
  })

  it('another centre’s code reads as wrong', async () => {
    const foreign = await inCentre(db, CENTRE_IDS.sever, async (tx) => {
      const rule = await tx.discountRule.create({
        data: { centreId: CENTRE_IDS.sever, kind: 'percent', value: 100 },
        select: { id: true },
      })
      return tx.discountCode.create({
        data: { centreId: CENTRE_IDS.sever, discountRuleId: rule.id, code: 'SEVER-000000000000' },
        select: { code: true },
      })
    })
    const res = await checkout.price([2], foreign.code)
    expect(res.body).toEqual(refused('CODE_NOT_VALID', 'This code is not valid.'))
  })
})
