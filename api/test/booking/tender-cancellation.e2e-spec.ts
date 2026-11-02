import { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { FeeKind } from '../../generated/prisma'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { endedTenders } from '../../src/booking/cancellation/ended-tenders'
import { CANCEL_PATH, NO_SHOW_PATH } from '../../src/booking/config'
import { PAYMENT_REFUNDS_PATH, PAYMENTS_PATH } from '../../src/payments/config'
import { LedgerService } from '../../src/sales/ledger/ledger.service'
import { mailWorkers } from '../payments/document-fixtures'
import { jih, NOW } from '../products/code-fixtures'
import { anonymiseProfile } from '../utils/anonymised.utils'
import { getAuthHeader } from '../utils/auth.utils'
import { freezeDate } from '../utils/clock.utils'
import { JIH, setJihTiers } from '../utils/my-bookings.utils'
import {
  AFTER_START,
  AT_25_PERCENT,
  AT_50_PERCENT,
  COURT_MINOR,
  CUSTOMER,
  nextCode,
  RAKETA_MINOR,
  REASON,
  SQUASH,
  tenderEndFixtures,
} from './tender-end-fixtures'

const WATCH = PEOPLE_IDS.jihWatch
const VALUE_PER_USE = 22_500
const NO_SPLIT = { gatewayMinor: 0, cashMinor: 0, terminalMinor: 0, voucherMinor: 0, creditMinor: 0, importedMinor: 0 }
const answered = (res: request.Response, status = 200) => {
  expect({ status: res.status, body: res.status === status ? null : res.body }).toEqual({ status, body: null })
}

/** Passes design §5, §14, plan V8: a pass and a voucher when a booking ends. E-numbers are §3's. */
describe('Tenders when a booking ends', () => {
  let app: INestApplication
  let x: Awaited<ReturnType<typeof tenderEndFixtures>>

  const mix8 = async () => x.f.passOf(await x.f.mix8(), CUSTOMER)
  const voucher = async (faceMinor = 100_000) => {
    const code = nextCode()
    const id = await x.f.voucherOf(
      await x.f.voucher({ priceMinor: faceMinor, voucherValueMinor: faceMinor }),
      CUSTOMER,
      code,
    )
    return { id, code }
  }
  /** A voucher with 100 Kč, the rest of the 220 Kč court by terminal at the desk: the voucher is the older money. */
  const voucherAndTerminal = async () => {
    const { id: voucherId, code } = await voucher(10_000)
    const { id } = await x.checkedOut({ voucherCode: code }, 'pay_later')
    await x.takeAtDesk(id, 'card_terminal', COURT_MINOR - 10_000)
    expect(await x.statusOf(id)).toBe('confirmed_paid')
    return { id, voucherId }
  }

  beforeAll(async () => {
    x = await tenderEndFixtures()
    ;({ app } = x)
  })

  beforeEach(async () => {
    await x.reset()
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  afterAll(async () => {
    await app.close()
  })

  describe('endedTenders', () => {
    it.each([
      // S, F, P, then the walk, what comes back as uses, what is kept, uses back, uses kept: §5, row by row.
      ['fee 0, a pass only: the uses come back', 370, 0, 370, 0, 370, 0, 1, 0],
      ['a fee, a pass only: the uses stay and meet it', 370, 185, 370, 0, 0, 370, 0, 1],
      ['E9: a fee, a pass and money: only the money above the pass goes back', 420, 105, 370, 50, 0, 370, 0, 1],
      ['a fee above the pass: it takes the rest of the money first', 420, 400, 370, 20, 0, 370, 0, 1],
      ['fee 0, a pass and money: the uses and the money both come back', 420, 0, 370, 50, 370, 0, 1, 0],
      ['a fee above everything: nothing goes back', 370, 500, 370, 0, 0, 370, 0, 1],
      ['no pass: the old rule', 400, 100, 0, 300, 0, 0, 0, 1],
      ['no pass, no fee', 400, 0, 0, 400, 0, 0, 1, 0],
      ['nothing settled', 0, 100, 0, 0, 0, 0, 0, 1],
    ])('%s', (_name, settledMinor, feeMinor, passMinor, walk, returned, kept, usesBack, usesKept) => {
      expect(endedTenders({ settledMinor, feeMinor, passMinor, passUses: 1, passDead: false })).toMatchObject({
        walkRefundMinor: walk,
        passReturnedMinor: returned,
        keptMinor: kept,
        passUsesReturned: usesBack,
        passUsesKept: usesKept,
      })
    })
  })

  describe('a pass', () => {
    it('E7: cancelled in the free window: uses back, value back, order 0, revenue 0, no refund', async () => {
      const passId = await mix8()
      const before = await x.passBalance(passId)
      const { id } = await x.checkedOut({ passId }, 'none')
      expect(await x.passBalance(passId)).toBe(before - VALUE_PER_USE)
      expect(await x.remainingOn(passId)).toBe(4)

      expect((await x.myBooking(id)).cancellation).toMatchObject({
        allowed: true,
        feeMinor: 0,
        refundMinor: 0,
        passUsesReturned: 1,
        passUsesKept: 0,
        refundSplit: NO_SPLIT,
      })

      const res = await x.cancelAsCustomer(id, 0)
      answered(res)
      expect(res.body).toMatchObject({ status: 'cancelled', passUse: null, voucherMinor: 0 })
      expect(await x.usesOf(id)).toEqual([
        { kind: 'booking', delta: -1, actorKind: 'customer' },
        { kind: 'return', delta: 1, actorKind: 'customer' },
      ])
      expect(await x.remainingOn(passId)).toBe(5)
      expect(await x.passBalance(passId)).toBe(before)
      expect(await x.orderBalance(id)).toBe(0)
      expect(await x.revenue()).toBe(0)
      expect(await x.refundsOf(id)).toEqual([])
    })

    it('E8: cancelled at a fee: uses stay, a fee line and no fee part, revenue reads the use’s value, not the fee', async () => {
      const passId = await mix8()
      const { id, orderId } = await x.checkedOut({ passId }, 'none')
      freezeDate(AT_50_PERCENT)
      const feeMinor = COURT_MINOR / 2
      expect((await x.myBooking(id)).cancellation).toMatchObject({
        feeMinor,
        refundMinor: 0,
        becomesDebt: false,
        passUsesReturned: 0,
        passUsesKept: 1,
      })

      const res = await x.cancelAsCustomer(id, feeMinor)
      answered(res)
      expect(res.body.passUse).toEqual({ passName: 'Mix 8', uses: 1, coveredMinor: COURT_MINOR })
      expect(await x.remainingOn(passId)).toBe(4)
      expect(await x.orderBalance(id)).toBe(0)
      // The one case where "revenue kept = F" doesn't hold (§5).
      expect(await x.revenue()).toBe(0 - VALUE_PER_USE)
      expect(await x.refundsOf(id)).toEqual([])
      const parts = await x.onJih((tx) =>
        tx.orderDuePart.findMany({ where: { orderId, purpose: 'fee' }, select: { amountMinor: true } }),
      )
      expect(parts).toEqual([])
      const lines = await x.onJih((tx) =>
        tx.orderLine.findMany({ where: { bookingId: id, kind: 'cancellation_fee' }, select: { amountMinor: true } }),
      )
      expect(lines).toEqual([{ amountMinor: feeMinor }])
    })

    it('E9: a pass and a paid add-on at a fee: `refund` gets only the walk, the card money, in one row', async () => {
      const passId = await mix8()
      const { id } = await x.passWithAddOn(passId)
      await x.takeAtDesk(id, 'card_terminal', RAKETA_MINOR)
      freezeDate(AT_25_PERCENT)
      const feeMinor = (COURT_MINOR + RAKETA_MINOR) / 4
      const { actions } = await x.panel(id, 'test-reception-refund')
      expect(actions.cancel).toMatchObject({
        feeMinor,
        debtMinor: 0,
        refundMinor: RAKETA_MINOR,
        passUsesReturned: 0,
        passUsesKept: 1,
        refundSplit: { ...NO_SPLIT, terminalMinor: RAKETA_MINOR, voucherMinor: 0 },
      })

      answered(await x.staffEnd(id, CANCEL_PATH, { refund: REASON }))
      expect(await x.refundsOf(id)).toEqual([
        {
          amountMinor: RAKETA_MINOR,
          target: 'original_method',
          tender: 'card_terminal',
          status: 'accepted',
          paymentId: expect.any(String),
        },
      ])
      expect(await x.remainingOn(passId)).toBe(4)
      expect(await x.orderBalance(id)).toBe(0)
      expect(await x.revenue()).toBe(0 - VALUE_PER_USE)
    })

    it('the panel names what the pass settled, so the rest of what is settled is other money', async () => {
      const passId = await mix8()
      const { id } = await x.checkedOut({ passId }, 'none')
      expect((await x.panel(id)).passUse).toEqual({ passName: 'Mix 8', uses: 1, coveredMinor: COURT_MINOR })
      expect((await x.myBooking(id)).passUse).toEqual({ passName: 'Mix 8', uses: 1, coveredMinor: COURT_MINOR })
    })

    it('a free cancel of a pass and a paid add-on: the uses back, the money through the walk', async () => {
      const passId = await mix8()
      const { id } = await x.passWithAddOn(passId)
      await x.takeAtDesk(id, 'card_terminal', RAKETA_MINOR)
      expect((await x.panel(id, 'test-reception-refund')).actions.cancel).toMatchObject({
        refundMinor: RAKETA_MINOR,
        passUsesReturned: 1,
        passUsesKept: 0,
      })
      answered(await x.staffEnd(id, CANCEL_PATH, { refund: REASON }))
      expect((await x.refundsOf(id)).map((row) => row.amountMinor)).toEqual([RAKETA_MINOR])
      expect(await x.remainingOn(passId)).toBe(5)
      expect(await x.orderBalance(id)).toBe(0)
      expect(await x.revenue()).toBe(0)
    })

    it('needs no Refund permission when no money moves, with or without a fee (G-V11), and is audited', async () => {
      const passId = await mix8()
      const free = await x.checkedOut({ passId }, 'none', 2)
      answered(await x.staffEnd(free.id, CANCEL_PATH, {}, 'test-reception'))
      const audit = await x.onJih((tx) =>
        tx.auditLogEntry.findMany({
          where: { centreId: JIH, entityType: 'Pass', entityId: passId },
          select: { newValues: true },
        }),
      )
      expect(audit.map((row) => row.newValues)).toContainEqual(
        expect.objectContaining({ action: 'returned', bookingId: free.id, uses: 1 }),
      )

      const paid = await x.checkedOut({ passId }, 'none', 3)
      freezeDate(AT_50_PERCENT)
      answered(await x.staffEnd(paid.id, CANCEL_PATH, {}, 'test-reception'))
    })

    it('a waived fee is a fee of 0: the uses come back, and the figure was in the preview', async () => {
      const passId = await mix8()
      const { id } = await x.checkedOut({ passId }, 'none')
      freezeDate(AT_50_PERCENT)
      const { actions } = await x.panel(id, 'test-centre-admin')
      expect(actions.cancel).toMatchObject({
        feeMinor: COURT_MINOR / 2,
        waivable: true,
        refundMinor: 0,
        refundIfWaivedMinor: 0,
        passUsesReturnedIfWaived: 1,
        passUsesKept: 1,
      })
      answered(await x.staffEnd(id, CANCEL_PATH, { waiveFee: true }, 'test-centre-admin'))
      expect(await x.remainingOn(passId)).toBe(5)
      expect(await x.refundsOf(id)).toEqual([])
      expect(await x.revenue()).toBe(0)
    })

    it('one court of two: only that court’s use comes back, the other stands on its own', async () => {
      const passId = await mix8()
      const { bookingIds, res } = await x.customer.checkout([{ n: 2 }, { n: 3 }], { passId }, 'none')
      answered(res)
      const [first = '', second = ''] = bookingIds
      expect(await x.remainingOn(passId)).toBe(3)
      answered(await x.cancelAsCustomer(first, 0))
      expect(await x.remainingOn(passId)).toBe(4)
      expect(await x.statusOf(second)).toBe('confirmed_paid')
      expect(await x.orderBalance(first)).toBe(0)
      expect(await x.orderBalance(second)).toBe(0)
      expect(await x.revenue()).toBe(0 - VALUE_PER_USE)
    })

    it('Review Focus 12: E18’s residual draw reversed and drawn again reaches zero exactly', async () => {
      const product = await x.onJih((tx) =>
        tx.product.create({
          data: {
            centreId: JIH,
            updatedBy: 'seed',
            soldOnline: true,
            soldAtDesk: true,
            kind: 'pass',
            name: 'Tři vstupy',
            priceMinor: 10_000,
            vatRateBp: 2100,
            items: { create: [{ activityId: SQUASH, uses: 3, minutesPerUse: 60 }] },
          },
        }),
      )
      const passId = await x.f.passOf(product, CUSTOMER)
      await x.checkedOut({ passId }, 'none', 1)
      await x.checkedOut({ passId }, 'none', 2)
      const third = await x.checkedOut({ passId }, 'none', 3)
      expect(await x.passBalance(passId)).toBe(0)
      answered(await x.cancelAsCustomer(third.id, 0))
      // What came back is what the third draw took, 33,34, read from its entries; never 33,33.
      expect(await x.passBalance(passId)).toBe(3_334)
      await x.checkedOut({ passId }, 'none', 4)
      expect(await x.passBalance(passId)).toBe(0)
    })
  })

  describe('a voucher', () => {
    it('E13: paid by voucher, cancelled free: all back on it, a refund row and a credit note, revenue 0', async () => {
      const { id: voucherId, code } = await voucher()
      const { id } = await x.checkedOut({ voucherCode: code }, 'none')
      expect(await x.voucherLeft(voucherId)).toBe(100_000 - COURT_MINOR)
      expect((await x.myBooking(id)).cancellation).toMatchObject({
        allowed: true,
        refundMinor: COURT_MINOR,
        refundSplit: { ...NO_SPLIT, voucherMinor: COURT_MINOR },
        passUsesReturned: 0,
        passUsesKept: 0,
      })

      const res = await x.cancelAsCustomer(id, 0)
      answered(res)
      expect(res.body.voucherMinor).toBe(0)
      expect(await x.voucherLeft(voucherId)).toBe(100_000)
      expect(await x.refundsOf(id)).toEqual([
        {
          amountMinor: COURT_MINOR,
          target: 'original_method',
          tender: 'voucher',
          status: 'accepted',
          paymentId: expect.any(String),
        },
      ])
      expect(await x.orderBalance(id)).toBe(0)
      expect(await x.revenue()).toBe(0)
      const documents = await x.onJih((tx) =>
        tx.billingDocument.findMany({
          where: { refund: { bookingId: id } },
          select: { kind: true, totalMinor: true },
        }),
      )
      expect(documents).toEqual([{ kind: 'credit_note', totalMinor: COURT_MINOR }])
    })

    it('E14: cancelled at a fee: the rest back on it, revenue is the fee', async () => {
      const { id: voucherId, code } = await voucher()
      const { id } = await x.checkedOut({ voucherCode: code }, 'none')
      freezeDate(AT_25_PERCENT)
      const feeMinor = COURT_MINOR / 4
      const rest = COURT_MINOR - feeMinor
      expect((await x.myBooking(id)).cancellation).toMatchObject({
        feeMinor,
        refundMinor: rest,
        refundSplit: { ...NO_SPLIT, voucherMinor: rest },
      })
      answered(await x.cancelAsCustomer(id, feeMinor))
      expect(await x.voucherLeft(voucherId)).toBe(100_000 - feeMinor)
      expect(await x.orderBalance(id)).toBe(0)
      expect(await x.revenue()).toBe(0 - feeMinor)
      const entries = await x.onJih((tx) => x.app.get(LedgerService).tenderEntriesOf(tx, id))
      expect(entries.voucherMinor).toBe(feeMinor)
    })

    it('voucher and card, at a fee: the card first, the fee stays on the voucher', async () => {
      const { id, voucherId } = await voucherAndTerminal()
      freezeDate(AT_50_PERCENT)
      const feeMinor = COURT_MINOR / 2
      const { actions } = await x.panel(id, 'test-reception-refund')
      expect(actions.cancel).toMatchObject({
        feeMinor,
        refundMinor: feeMinor,
        refundSplit: { ...NO_SPLIT, terminalMinor: feeMinor, voucherMinor: 0 },
      })
      answered(await x.staffEnd(id, CANCEL_PATH, { refund: REASON }))
      expect((await x.refundsOf(id)).map(({ tender, amountMinor }) => ({ tender, amountMinor }))).toEqual([
        { tender: 'card_terminal', amountMinor: feeMinor },
      ])
      expect(await x.voucherLeft(voucherId)).toBe(0)
      expect(await x.orderBalance(id)).toBe(0)
      expect(await x.revenue()).toBe(0 - feeMinor)
    })

    it('a voucher paid after the card at the desk: the card first all the same (G-V11)', async () => {
      const { id: voucherId, code } = await voucher(10_000)
      const { id } = await x.checkedOut({}, 'pay_later')
      await x.takeAtDesk(id, 'card_terminal', COURT_MINOR - 10_000)
      await x.takeAtDesk(id, 'voucher', 10_000, code)
      freezeDate(AT_50_PERCENT)
      answered(await x.staffEnd(id, CANCEL_PATH, { refund: REASON }))
      expect((await x.refundsOf(id)).map(({ tender, amountMinor }) => ({ tender, amountMinor }))).toEqual([
        { tender: 'card_terminal', amountMinor: COURT_MINOR / 2 },
      ])
      expect(await x.voucherLeft(voucherId)).toBe(0)
    })

    it('voucher and card, free: split by tender, each row back where it came from', async () => {
      const { id, voucherId } = await voucherAndTerminal()
      const { actions } = await x.panel(id, 'test-reception-refund')
      expect(actions.cancel.refundSplit).toEqual({
        ...NO_SPLIT,
        terminalMinor: COURT_MINOR - 10_000,
        voucherMinor: 10_000,
      })
      answered(await x.staffEnd(id, CANCEL_PATH, { refund: REASON }))
      expect((await x.refundsOf(id)).map(({ tender, amountMinor }) => ({ tender, amountMinor }))).toEqual([
        { tender: 'card_terminal', amountMinor: COURT_MINOR - 10_000 },
        { tender: 'voucher', amountMinor: 10_000 },
      ])
      expect(await x.voucherLeft(voucherId)).toBe(10_000)
    })

    it.each(['original_method', 'credit'] as const)(
      'Review Focus 11: voucher money never leaves as cash or credit when the target says %s',
      async (target) => {
        const { id: voucherId, code } = await voucher()
        const { id } = await x.checkedOut({ voucherCode: code }, 'none')
        answered(await x.staffEnd(id, CANCEL_PATH, { refund: { target, reason: 'customer_request' } }))
        expect(await x.voucherLeft(voucherId)).toBe(100_000)
        expect(await x.creditOf(CUSTOMER)).toBe(0)
        expect(await x.refundsOf(id)).toEqual([
          expect.objectContaining({ target: 'original_method', tender: 'voucher', amountMinor: COURT_MINOR }),
        ])
      },
    )

    it('the manual route treats it the same: the voucher, whatever the target', async () => {
      const { id: voucherId, code } = await voucher()
      const { id } = await x.checkedOut({ voucherCode: code }, 'none')
      const payment = await x.onJih((tx) =>
        tx.payment.findFirstOrThrow({ where: { giftVoucherId: voucherId }, select: { id: true } }),
      )
      const res = await request(app.getHttpServer())
        .post(jih(`/${PAYMENTS_PATH}/${payment.id}/${PAYMENT_REFUNDS_PATH}`))
        .set(getAuthHeader('test-reception-refund'))
        .send({
          clientRequestId: '11111111-1111-4111-8111-111111111111',
          amountMinor: 5_000,
          target: 'credit',
          reason: 'customer_request',
        })
      answered(res, 201)
      expect(await x.voucherLeft(voucherId)).toBe(100_000 - COURT_MINOR + 5_000)
      expect(await x.creditOf(CUSTOMER)).toBe(0)
      expect(await x.statusOf(id)).toBe('confirmed_unpaid')
    })

    it('Review Focus 11: past its date the money goes to credit, not to a dead voucher, and the preview says so', async () => {
      const { id: voucherId, code } = await voucher()
      const { id } = await x.checkedOut({ voucherCode: code }, 'none')
      await x.onJih((tx) =>
        tx.giftVoucher.update({ where: { id: voucherId }, data: { validUntil: new Date('2026-11-09') } }),
      )
      expect((await x.myBooking(id)).cancellation).toMatchObject({
        allowed: true,
        refundMinor: COURT_MINOR,
        refundSplit: { ...NO_SPLIT, creditMinor: COURT_MINOR },
      })
      const leftBefore = await x.voucherLeft(voucherId)
      answered(await x.cancelAsCustomer(id, 0))
      expect(await x.voucherLeft(voucherId)).toBe(leftBefore)
      expect(await x.creditOf(CUSTOMER)).toBe(COURT_MINOR)
      expect(await x.refundsOf(id)).toEqual([
        {
          amountMinor: COURT_MINOR,
          target: 'credit',
          tender: null,
          status: 'accepted',
          paymentId: expect.any(String),
        },
      ])
      expect(await x.orderBalance(id)).toBe(0)
      // A refund that went to credit still counts as gone from what the voucher settled (V1).
      const entries = await x.onJih((tx) => x.app.get(LedgerService).tenderEntriesOf(tx, id))
      expect(entries.voucherMinor).toBe(0)
    })

    it('on its last day it is still the voucher’s, by the centre’s date', async () => {
      const { id: voucherId, code } = await voucher()
      const { id } = await x.checkedOut({ voucherCode: code }, 'none')
      await x.onJih((tx) =>
        tx.giftVoucher.update({ where: { id: voucherId }, data: { validUntil: new Date('2026-11-10') } }),
      )
      answered(await x.cancelAsCustomer(id, 0))
      expect(await x.voucherLeft(voucherId)).toBe(100_000)
      expect(await x.creditOf(CUSTOMER)).toBe(0)
    })

    it('a voided voucher can’t spend either: to credit', async () => {
      const { id: voucherId, code } = await voucher()
      const { id } = await x.checkedOut({ voucherCode: code }, 'none')
      await x.onJih((tx) => tx.giftVoucher.update({ where: { id: voucherId }, data: { voidedAt: new Date() } }))
      answered(await x.cancelAsCustomer(id, 0))
      expect(await x.creditOf(CUSTOMER)).toBe(COURT_MINOR)
    })

    it('past its date with no one to hold credit: refused, and nothing written', async () => {
      const code = nextCode()
      const voucherId = await x.f.voucherOf(await x.f.voucher(), WATCH, code)
      const { bookingIds, res } = await x.f
        .as('test-customer-watch')
        .checkout([{ n: 2 }], { voucherCode: code }, 'none')
      answered(res)
      const [id = ''] = bookingIds
      await x.onJih(async (tx) => {
        await tx.giftVoucher.update({ where: { id: voucherId }, data: { validUntil: new Date('2026-11-09') } })
        await anonymiseProfile(tx, WATCH, new Date())
      })
      const refused = await x.staffEnd(id, CANCEL_PATH, { refund: REASON })
      expect({ status: refused.status, code: refused.body.code }).toEqual({ status: 409, code: 'REFUND_UNAVAILABLE' })
      expect(await x.refundsOf(id)).toEqual([])
    })

    it('needs the Refund permission, as any money: 403, then the same call with it', async () => {
      const { code } = await voucher()
      const { id } = await x.checkedOut({ voucherCode: code }, 'none')
      answered(await x.staffEnd(id, CANCEL_PATH, { refund: REASON }, 'test-reception'), 403)
      answered(await x.staffEnd(id, CANCEL_PATH, { refund: REASON }))
    })

    it('the day’s list shows a refund to the voucher in the voucher’s row', async () => {
      const { code } = await voucher()
      const { id } = await x.checkedOut({ voucherCode: code }, 'none')
      answered(await x.cancelAsCustomer(id, 0))
      const day = await request(app.getHttpServer())
        .get(`${jih('/reception/payments/daily')}?date=2026-11-10&pageSize=100`)
        .set(getAuthHeader('test-reception-refund'))
        .expect(200)
      const row = day.body.byMethod.find((method: { method: string }) => method.method === 'voucher')
      expect(row).toMatchObject({ count: 1, refundCount: 1, sumMinor: 0 })
    })
  })

  describe('a no-show', () => {
    it('its usual fee keeps the uses: no refund, order 0, revenue the use’s value', async () => {
      const passId = await mix8()
      const { id } = await x.checkedOut({ passId }, 'none')
      freezeDate(AFTER_START)
      expect((await x.panel(id, 'test-reception-refund')).actions.noShow).toMatchObject({
        feeMinor: COURT_MINOR,
        debtMinor: 0,
        refundMinor: 0,
        passUsesReturned: 0,
        passUsesKept: 1,
      })
      answered(await x.staffEnd(id, NO_SHOW_PATH, {}, 'test-reception'))
      expect(await x.remainingOn(passId)).toBe(4)
      expect(await x.orderBalance(id)).toBe(0)
      expect(await x.revenue()).toBe(0 - VALUE_PER_USE)
    })

    it('at 0 %, the uses come back and it still counts as a strike', async () => {
      await x.onJih((tx) =>
        setJihTiers(tx, [
          { beforeStart: null, beforeStartUnit: null, feeKind: FeeKind.percent, feeValue: 0, noShow: true },
        ]),
      )
      const passId = await mix8()
      const { id } = await x.checkedOut({ passId }, 'none')
      freezeDate(AFTER_START)
      expect((await x.panel(id)).actions.noShow).toMatchObject({ feeMinor: 0, passUsesReturned: 1, passUsesKept: 0 })
      answered(await x.staffEnd(id, NO_SHOW_PATH, {}, 'test-reception'))
      expect(await x.remainingOn(passId)).toBe(5)
      expect(await x.orderBalance(id)).toBe(0)
      expect(await x.revenue()).toBe(0)
      const event = await x.onJih((tx) =>
        tx.bookingEvent.findFirstOrThrow({
          where: { bookingId: id, toStatus: 'no_show' },
          select: { limitStrike: true },
        }),
      )
      expect(event.limitStrike).toBe(true)
    })

    describe('on a pass that can no longer take its uses back', () => {
      const atNoFee = () =>
        x.onJih((tx) =>
          setJihTiers(tx, [
            { beforeStart: null, beforeStartUnit: null, feeKind: FeeKind.percent, feeValue: 0, noShow: true },
          ]),
        )
      /** Sold, drawn on a court, the court played and swept to `completed`, then the given change to the pass. */
      const playedOn = async (data: object) => {
        const passId = await mix8()
        const { id } = await x.checkedOut({ passId }, 'none')
        freezeDate(AFTER_START)
        await x.onJih(async (tx) => {
          await tx.booking.update({ where: { id }, data: { status: 'completed' } })
          await tx.pass.update({ where: { id: passId }, data })
        })
        return { passId, id }
      }
      const expectUseStaysEarned = async (passId: string, id: string, balanceMinor: number) => {
        expect((await x.panel(id)).actions.noShow).toMatchObject({
          allowed: true,
          feeMinor: 0,
          refundMinor: 0,
          passUsesReturned: 0,
          passUsesKept: 1,
        })
        answered(await x.staffEnd(id, NO_SHOW_PATH, {}, 'test-reception'))
        expect(await x.remainingOn(passId)).toBe(4)
        expect(await x.passBalance(passId)).toBe(balanceMinor)
        expect(await x.orderBalance(id)).toBe(0)
        expect(await x.revenue()).toBe(0 - VALUE_PER_USE)
        expect(await x.onJih((tx) => tx.passUse.count({ where: { bookingId: id, kind: 'return' } }))).toBe(0)
      }

      it('a no-show of a completed booking on a voided pass: the use stays earned, no value moves', async () => {
        await atNoFee()
        const { passId, id } = await playedOn({ voidedAt: new Date('2026-11-12T09:00:00.000Z') })
        await expectUseStaysEarned(passId, id, 180_000 - VALUE_PER_USE)
      })

      it('the same on a pass past its last day', async () => {
        await atNoFee()
        const { passId, id } = await playedOn({ validUntil: new Date('2026-11-11T00:00:00.000Z') })
        await expectUseStaysEarned(passId, id, 180_000 - VALUE_PER_USE)
      })

      it('its last day is still alive, by the centre’s date: the uses come back', async () => {
        await atNoFee()
        const { passId, id } = await playedOn({ validUntil: new Date('2026-11-12T00:00:00.000Z') })
        expect((await x.panel(id)).actions.noShow).toMatchObject({ passUsesReturned: 1, passUsesKept: 0 })
        answered(await x.staffEnd(id, NO_SHOW_PATH, {}, 'test-reception'))
        expect(await x.remainingOn(passId)).toBe(5)
      })

      it('a free cancel on a voided pass, a free-time pass being the way there: the customer is told, the use stays', async () => {
        const passId = await mix8()
        const { id } = await x.checkedOut({ passId }, 'none')
        await x.onJih((tx) => tx.pass.update({ where: { id: passId }, data: { voidedAt: new Date(NOW) } }))
        const preview = (await x.myBooking(id)).cancellation
        expect(preview).toMatchObject({ feeMinor: 0, refundMinor: 0, passUsesReturned: 0, passUsesKept: 1 })
        answered(await x.cancelAsCustomer(id, 0))
        expect(await x.remainingOn(passId)).toBe(4)
        expect(await x.onJih((tx) => tx.passUse.count({ where: { bookingId: id, kind: 'return' } }))).toBe(0)
        expect(await x.orderBalance(id)).toBe(0)
      })

      it('a waiver on a dead pass keeps the use too, and the preview says so', async () => {
        const passId = await mix8()
        const { id } = await x.checkedOut({ passId }, 'none')
        freezeDate(AT_50_PERCENT)
        await x.onJih((tx) => tx.pass.update({ where: { id: passId }, data: { voidedAt: new Date(NOW) } }))
        const { actions } = await x.panel(id, 'test-centre-admin')
        expect(actions.cancel).toMatchObject({ waivable: true, passUsesReturnedIfWaived: 0, passUsesKept: 1 })
        answered(await x.staffEnd(id, CANCEL_PATH, { waiveFee: true }, 'test-centre-admin'))
        expect(await x.remainingOn(passId)).toBe(4)
      })
    })

    it('voucher and card: as a cancel', async () => {
      await x.onJih((tx) =>
        setJihTiers(tx, [
          { beforeStart: null, beforeStartUnit: null, feeKind: FeeKind.percent, feeValue: 5000, noShow: true },
        ]),
      )
      const { id, voucherId } = await voucherAndTerminal()
      freezeDate(AFTER_START)
      answered(await x.staffEnd(id, NO_SHOW_PATH, { refund: REASON }))
      expect((await x.refundsOf(id)).map(({ tender, amountMinor }) => ({ tender, amountMinor }))).toEqual([
        { tender: 'card_terminal', amountMinor: COURT_MINOR / 2 },
      ])
      expect(await x.voucherLeft(voucherId)).toBe(0)
      expect(await x.orderBalance(id)).toBe(0)
    })
  })

  describe('the mails say what happened', () => {
    const nbsp = (text: string) => text.replaceAll(String.fromCodePoint(0xa0), ' ')
    /** The workers' run, as the customer reads it. Other tests' rows go out here too, so a mail is found by its words. */
    const delivered = async () => {
      const { sender, render, send } = mailWorkers(app)
      await render.run(JIH)
      await send.run()
      return sender.sent.map(({ subject, text }) => ({ subject: nbsp(subject), text: nbsp(text) }))
    }

    it('a voucher: its line in the cancellation, and the refund’s own mail', async () => {
      const { code } = await voucher()
      const { id } = await x.checkedOut({ voucherCode: code }, 'none')
      answered(await x.cancelAsCustomer(id, 0))
      const sent = await delivered()
      expect(sent.map(({ text }) => text)).toContainEqual(expect.stringContaining('Vrácení 220 Kč: na poukaz'))
      expect(sent.find(({ subject }) => subject === 'Vrácení 220 Kč')?.text).toContain('220 Kč jsme vrátili na poukaz.')
    })

    it('a pass: what became of the uses, with no refund line, returned or kept', async () => {
      const passId = await mix8()
      const free = await x.checkedOut({ passId }, 'none', 2)
      answered(await x.cancelAsCustomer(free.id, 0))
      const first = (await delivered()).filter(({ subject }) => subject.startsWith('Rezervace zrušena'))
      expect(first.map(({ text }) => text)).toContainEqual(
        expect.stringContaining('Vstupy z permanentky (1) jsme vrátili.'),
      )
      const charged = await x.checkedOut({ passId }, 'none', 3)
      freezeDate(AT_50_PERCENT)
      answered(await x.cancelAsCustomer(charged.id, COURT_MINOR / 2))
      const mail = (await delivered()).find(({ subject }) => subject.startsWith('Rezervace zrušena'))
      expect(mail?.text).toContain('Vstupy z permanentky (1) se nevrací.')
      expect(mail?.text).not.toContain('Vrácení')
    })
  })
})
