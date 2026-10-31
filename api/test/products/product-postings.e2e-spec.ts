import { HttpStatus } from '@nestjs/common'

import { LedgerAccountKind, LedgerTransactionKind } from '../../generated/prisma'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { AppException } from '../../src/common/exceptions/app.exception'
import { settledByBooking } from '../../src/sales/ledger/balances'
import { LedgerService } from '../../src/sales/ledger/ledger.service'
import { paymentEntries } from '../../src/sales/ledger/posting'
import {
  deskDrawEntries,
  passSettlementEntries,
  reversalEntries,
  saleEntries,
  voidEntries,
  voucherRedeemEntries,
} from '../../src/sales/ledger/product-postings'
import { readPgSmokeRun } from '../pg-db'
import { JIH, lineOf, OrderFixtures, orderFixtures } from '../sales/order-fixtures'
import { asApp, OwnerTx } from '../utils/centre.utils'
import { beforeAccountWrite, clearCentreLedger } from '../utils/ledger.utils'

const SYSTEM = { kind: 'system', staffId: null } as const
const CUSTOMER = PEOPLE_IDS.jihCustomer
const OCCURRED_AT = new Date('2042-03-01T10:00:00Z')
const USE = 22_500
const PAST_ZERO = /ledger_credit_not_negative: (pass|gift_voucher) account .* would go past zero/
/** Only real PostgreSQL has parallel connections; PGlite runs one transaction at a time. */
const onPg = readPgSmokeRun() ? it : it.skip

type Posting = Pick<Parameters<LedgerService['post']>[1], 'kind' | 'entries'>

/** Resolves for everyone once `parties` callers are waiting: both postings have read, and neither has written. */
const barrier = (parties: number): (() => Promise<void>) => {
  let open: () => void = () => undefined
  const opened = new Promise<void>((resolve) => {
    open = resolve
  })
  let waiting = 0
  return () => {
    waiting += 1
    if (waiting === parties) open()
    return opened
  }
}

/**
 * Passes design §3, worked examples by number, plan V1. Figures in haléře. E5, E7–E9, E13, E14 and E17 need the routes of
 * later tasks. This suite also runs on real PostgreSQL (`jest-e2e-pg.json`): the guards and the races are real only there.
 */
describe('Product postings (passes V1)', () => {
  let f: OrderFixtures
  let ledger: LedgerService
  let passProductId: string
  let voucherProductId: string
  let hour = 7
  let day = 1

  /** A free slot of the far-future month, for a booking. */
  const nextSlot = (): [number, number] => {
    hour += 1
    if (hour > 20) {
      hour = 8
      day += 1
    }
    return [day, hour]
  }

  const asJihApp = <T>(fn: (tx: OwnerTx) => Promise<T>) => asApp(f.db, JIH, fn)

  beforeAll(async () => {
    f = await orderFixtures()
    ledger = f.app.get(LedgerService)
    await f.inJih(async (tx) => {
      const base = { centreId: JIH, updatedBy: 'seed' }
      passProductId = (
        await tx.product.create({
          data: { ...base, name: 'Mix 8', kind: 'pass', priceMinor: 180_000, vatRateBp: 2100 },
          select: { id: true },
        })
      ).id
      voucherProductId = (
        await tx.product.create({
          data: {
            ...base,
            name: 'Poukaz',
            kind: 'gift_voucher',
            priceMinor: 100_000,
            vatRateBp: 0,
            voucherValueMinor: 100_000,
          },
          select: { id: true },
        })
      ).id
    })
  })

  afterAll(async () => {
    await f.app.close()
  })

  const newPass = async (): Promise<string> =>
    (
      await f.inJih((tx) =>
        tx.pass.create({
          data: {
            centreId: JIH,
            productId: passProductId,
            holderProfileId: CUSTOMER,
            validFrom: new Date('2042-01-01'),
          },
          select: { id: true },
        }),
      )
    ).id

  const newVoucher = async (): Promise<string> =>
    (
      await f.inJih((tx) =>
        tx.giftVoucher.create({
          data: { centreId: JIH, currency: 'CZK', productId: voucherProductId, faceValueMinor: 100_000 },
          select: { id: true },
        }),
      )
    ).id

  /** An order for a product: its charge part, no booking, nothing posted. */
  const saleOrder = (amountMinor: number): Promise<{ orderId: string; orderDuePartId: string }> =>
    f.inJih(async (tx) => {
      const { id: orderId } = await f.orders.createDraft(tx, {
        centreId: JIH,
        payerProfileId: CUSTOMER,
        currency: 'CZK',
        createdByStaffId: null,
        part: { purpose: 'charge', amountMinor, dueAt: OCCURRED_AT },
        updatedBy: null,
      })
      const { id: orderDuePartId } = await tx.orderDuePart.findFirstOrThrow({
        where: { orderId },
        select: { id: true },
      })
      return { orderId, orderDuePartId }
    })

  /** A confirmed Squash booking with its charge posted, and the charge part. */
  const booked = async (totalMinor: number) => {
    const [bookingDay, bookingHour] = nextSlot()
    const { orderId, bookingId } = await f.confirmedBooking(bookingDay, bookingHour, (id) => [
      lineOf(id, 'court_time', totalMinor),
    ])
    const { id: orderDuePartId } = await f.inJih((tx) =>
      tx.orderDuePart.findFirstOrThrow({ where: { orderId }, select: { id: true } }),
    )
    return { orderId, bookingId, orderDuePartId, duePart: { orderDuePartId, bookingId } }
  }

  const post = async (posting: Posting): Promise<string> => {
    const posted = await asJihApp((tx) => ledger.post(tx, { ...posting, actor: SYSTEM, occurredAt: OCCURRED_AT }))
    if (posted === null) throw new Error('This posting was expected to write.')
    return posted.transactionId
  }

  /** A transaction, entry by entry, as amounts per account kind; always asserted to sum to zero. */
  const entriesOf = async (
    transactionId: string,
  ): Promise<{ kind: LedgerTransactionKind; on: Partial<Record<LedgerAccountKind, number[]>> }> =>
    f.inJih(async (tx) => {
      const { kind } = await tx.ledgerTransaction.findUniqueOrThrow({
        where: { id: transactionId },
        select: { kind: true },
      })
      const rows = await tx.ledgerEntry.findMany({
        where: { transactionId },
        select: { amountMinor: true, account: { select: { kind: true } } },
        orderBy: { id: 'asc' },
      })
      expect(rows.reduce((sum, row) => sum + row.amountMinor, 0n)).toBe(0n)
      const on: Partial<Record<LedgerAccountKind, number[]>> = {}
      for (const row of rows) on[row.account.kind] = [...(on[row.account.kind] ?? []), Number(row.amountMinor)]
      return { kind, on }
    })

  const sumOn = (where: { orderId: string } | { kind: LedgerAccountKind }): Promise<number> =>
    f.inJih(async (tx) => {
      const { _sum } = await tx.ledgerEntry.aggregate({
        where: { centreId: JIH, account: where },
        _sum: { amountMinor: true },
      })
      return Number(_sum.amountMinor ?? 0n)
    })
  const revenue = (): Promise<number> => sumOn({ kind: 'revenue' })

  const passBalance = async (passId: string): Promise<number> =>
    (await asJihApp((tx) => ledger.passBalances(tx, [passId]))).get(passId) ?? Number.NaN
  const voucherBalance = async (voucherId: string): Promise<number> =>
    (await asJihApp((tx) => ledger.voucherBalances(tx, [voucherId]))).get(voucherId) ?? Number.NaN
  const settled = async (bookingId: string): Promise<number> =>
    (await asJihApp((tx) => settledByBooking(tx, [bookingId]))).get(bookingId) ?? Number.NaN

  /** The price of a holding and the money for it: `order_charge` or `voucher_issue`, then `payment`. */
  const soldFor = async (
    holding: Parameters<typeof saleEntries>[0]['holding'],
    amountMinor: number,
    tender: 'cash' | 'gateway' = 'cash',
  ) => {
    const order = await saleOrder(amountMinor)
    const sale = await post(saleEntries({ ...order, holding, amountMinor }))
    const payment = await post({
      kind: 'payment',
      entries: paymentEntries({ tender, amountMinor, roundingMinor: 0 }, [{ ...order, bookingId: null, amountMinor }]),
    })
    return { ...order, sale, payment }
  }

  /** A pass sold for cash, holding `amountMinor`. */
  const soldPass = async (amountMinor = 180_000): Promise<string> => {
    const passId = await newPass()
    await soldFor({ kind: 'pass', passId }, amountMinor)
    return passId
  }

  const soldVoucher = async (amountMinor = 100_000): Promise<string> => {
    const voucherId = await newVoucher()
    await soldFor({ kind: 'gift_voucher', voucherId }, amountMinor)
    return voucherId
  }

  /** The booking's settlement by a pass: one `pass_settlement`. */
  const settleByPass = (
    b: Awaited<ReturnType<typeof booked>>,
    passId: string,
    coveredMinor: number,
    valueMinor: number,
  ): Promise<string> =>
    post({
      kind: 'pass_settlement',
      entries: passSettlementEntries({ orderId: b.orderId, duePart: b.duePart, passId, coveredMinor, valueMinor }),
    })

  const redeem = (voucherId: string, b: Awaited<ReturnType<typeof booked>>, amountMinor: number): Promise<string> =>
    post({ kind: 'voucher_redeem', entries: voucherRedeemEntries(voucherId, [{ ...b, amountMinor }]) })

  describe('the worked examples', () => {
    it('E1: Mix 8 sold for cash', async () => {
      const passId = await newPass()
      const cashBefore = await sumOn({ kind: 'cash' })
      const { sale, payment, orderId } = await soldFor({ kind: 'pass', passId }, 180_000)
      expect(await entriesOf(sale)).toEqual({ kind: 'order_charge', on: { order: [180_000], pass: [-180_000] } })
      expect(await entriesOf(payment)).toEqual({ kind: 'payment', on: { cash: [180_000], order: [-180_000] } })
      expect(await sumOn({ orderId })).toBe(0)
      expect(await passBalance(passId)).toBe(180_000)
      expect((await sumOn({ kind: 'cash' })) - cashBefore).toBe(180_000)
    })

    it('E2: Squash 60 min, 370, by pass: revenue reads the use, the booking settled at its price', async () => {
      const passId = await soldPass()
      const before = await revenue()
      const b = await booked(37_000)
      const settlement = await settleByPass(b, passId, 37_000, USE)
      expect(await entriesOf(settlement)).toEqual({
        kind: 'pass_settlement',
        on: { pass: [USE], revenue: [14_500], order: [-37_000] },
      })
      expect(await sumOn({ orderId: b.orderId })).toBe(0)
      expect(await passBalance(passId)).toBe(157_500)
      expect((await revenue()) - before).toBe(-USE)
      expect(await settled(b.bookingId)).toBe(37_000)
      const rows = await f.inJih((tx) =>
        tx.ledgerEntry.findMany({
          where: { transactionId: settlement, account: { kind: 'order' } },
          select: { orderDuePartId: true, bookingId: true },
        }),
      )
      expect(rows).toEqual([b.duePart])
    })

    it('E3: off-peak 60 min, 200: the use is worth more than the court, revenue still reads the use', async () => {
      const passId = await soldPass()
      const before = await revenue()
      const b = await booked(20_000)
      expect(await entriesOf(await settleByPass(b, passId, 20_000, USE))).toEqual({
        kind: 'pass_settlement',
        on: { pass: [USE], revenue: [-2_500], order: [-20_000] },
      })
      expect(await sumOn({ orderId: b.orderId })).toBe(0)
      expect((await revenue()) - before).toBe(-USE)
    })

    it('E4: Squash 90 min, 555, two uses', async () => {
      const passId = await soldPass()
      const b = await booked(55_500)
      expect(await entriesOf(await settleByPass(b, passId, 55_500, 2 * USE))).toEqual({
        kind: 'pass_settlement',
        on: { pass: [45_000], revenue: [10_500], order: [-55_500] },
      })
      expect(await sumOn({ orderId: b.orderId })).toBe(0)
      expect(await passBalance(passId)).toBe(135_000)
    })

    it('E6: Squash 370 and an add-on 50: the pass covers the court, the gateway the rest', async () => {
      const passId = await soldPass()
      const b = await booked(42_000)
      await settleByPass(b, passId, 37_000, USE)
      expect(await sumOn({ orderId: b.orderId })).toBe(5_000)
      const payment = await post({
        kind: 'payment',
        entries: paymentEntries({ tender: 'gateway', amountMinor: 5_000, roundingMinor: 0 }, [
          { ...b, amountMinor: 5_000 },
        ]),
      })
      expect(await entriesOf(payment)).toEqual({
        kind: 'payment',
        on: { gateway_clearing: [5_000], order: [-5_000] },
      })
      expect(await sumOn({ orderId: b.orderId })).toBe(0)
      expect(await settled(b.bookingId)).toBe(42_000)
    })

    it('E10: voucher 1 000 sold', async () => {
      const voucherId = await newVoucher()
      const { sale, orderId } = await soldFor({ kind: 'gift_voucher', voucherId }, 100_000, 'gateway')
      expect(await entriesOf(sale)).toEqual({
        kind: 'voucher_issue',
        on: { order: [100_000], gift_voucher: [-100_000] },
      })
      expect(await sumOn({ orderId })).toBe(0)
      expect(await voucherBalance(voucherId)).toBe(100_000)
    })

    it('E11: booking 400 by voucher', async () => {
      const voucherId = await soldVoucher()
      const b = await booked(40_000)
      expect(await entriesOf(await redeem(voucherId, b, 40_000))).toEqual({
        kind: 'voucher_redeem',
        on: { gift_voucher: [40_000], order: [-40_000] },
      })
      expect(await voucherBalance(voucherId)).toBe(60_000)
      expect(await sumOn({ orderId: b.orderId })).toBe(0)
      expect(await settled(b.bookingId)).toBe(40_000)
    })

    it('E12: booking 370, voucher with 200 left, card for the rest', async () => {
      const voucherId = await soldVoucher(20_000)
      const b = await booked(37_000)
      await redeem(voucherId, b, 20_000)
      await post({
        kind: 'payment',
        entries: paymentEntries({ tender: 'gateway', amountMinor: 17_000, roundingMinor: 0 }, [
          { ...b, amountMinor: 17_000 },
        ]),
      })
      expect(await voucherBalance(voucherId)).toBe(0)
      expect(await sumOn({ orderId: b.orderId })).toBe(0)
    })

    it('a voucher across two bookings of one order keeps each share on its booking', async () => {
      const voucherId = await soldVoucher()
      const [first, second] = [await booked(30_000), await booked(10_000)]
      const posted = await post({
        kind: 'voucher_redeem',
        entries: voucherRedeemEntries(voucherId, [
          { ...first, amountMinor: 30_000 },
          { ...second, amountMinor: 10_000 },
        ]),
      })
      expect(await entriesOf(posted)).toEqual({
        kind: 'voucher_redeem',
        on: { gift_voucher: [40_000], order: [-30_000, -10_000] },
      })
      const held = await asJihApp((tx) =>
        Promise.all([ledger.tenderEntriesOf(tx, first.bookingId), ledger.tenderEntriesOf(tx, second.bookingId)]),
      )
      expect(held.map((one) => one.voucherMinor)).toEqual([30_000, 10_000])
    })

    it('E15: membership 4 800: revenue on sale, no account of its own', async () => {
      const before = await revenue()
      const accounts = () =>
        f.inJih((tx) => tx.ledgerAccount.count({ where: { kind: { in: ['pass', 'gift_voucher'] } } }))
      const accountsBefore = await accounts()
      const { sale, orderId } = await soldFor({ kind: 'membership' }, 480_000)
      expect(await entriesOf(sale)).toEqual({ kind: 'order_charge', on: { order: [480_000], revenue: [-480_000] } })
      expect(await sumOn({ orderId })).toBe(0)
      expect((await revenue()) - before).toBe(-480_000)
      expect(await accounts()).toBe(accountsBefore)
    })

    it('E16: a free-time use, 370: settled in full, nothing earned, and the free pass has no account', async () => {
      const passId = await newPass()
      const before = await revenue()
      const b = await booked(37_000)
      expect(await entriesOf(await settleByPass(b, passId, 37_000, 0))).toEqual({
        kind: 'pass_settlement',
        on: { revenue: [37_000], order: [-37_000] },
      })
      expect(await sumOn({ orderId: b.orderId })).toBe(0)
      expect((await revenue()) - before).toBe(0)
      expect(await f.inJih((tx) => tx.ledgerAccount.count({ where: { passId } }))).toBe(0)
      expect(await passBalance(passId)).toBe(0)
      const held = await asJihApp((tx) => ledger.tenderEntriesOf(tx, b.bookingId))
      expect(held.passMinor).toBe(37_000)
    })

    it('E18: 100 Kč with 3 uses: the last draw takes what is left, and the pass reaches zero exactly', async () => {
      const passId = await soldPass(10_000)
      const draws: string[] = []
      for (const valueMinor of [3_333, 3_333]) {
        const b = await booked(37_000)
        draws.push(await settleByPass(b, passId, 37_000, valueMinor))
      }
      const last = await booked(37_000)
      const left = await passBalance(passId)
      expect(left).toBe(3_334)
      await settleByPass(last, passId, 37_000, left)
      expect(await passBalance(passId)).toBe(0)

      // Review focus 12: the reversal takes the residual back, not a recomputed 33,33.
      const held = await asJihApp((tx) => ledger.tenderEntriesOf(tx, last.bookingId))
      expect(held.passMinor).toBe(37_000)
      const reversal = await post({ kind: 'pass_settlement', entries: reversalEntries(held.entries) })
      expect(await entriesOf(reversal)).toEqual({
        kind: 'pass_settlement',
        on: { pass: [-3_334], revenue: [-33_666], order: [37_000] },
      })
      expect(await passBalance(passId)).toBe(3_334)
      expect(await sumOn({ orderId: last.orderId })).toBe(37_000)
      expect(await settled(last.bookingId)).toBe(0)

      // Redrawn at a new price, as a move does: what stands is only the new draw, and reversing it again is exact.
      await settleByPass(last, passId, 37_000, left)
      expect(await passBalance(passId)).toBe(0)
      const redrawn = await asJihApp((tx) => ledger.tenderEntriesOf(tx, last.bookingId))
      expect(redrawn.passTransactionIds).toHaveLength(3)
      expect(redrawn.passMinor).toBe(37_000)
      expect(redrawn.entries.map((entry) => [entry.account.kind, entry.amountMinor]).sort()).toEqual([
        ['order', -37_000],
        ['pass', 3_334],
        ['system', 33_666],
      ])
    })

    it('Σ ledger_entry is zero over every posting above', async () => {
      expect(
        await f
          .inJih((tx) => tx.ledgerEntry.aggregate({ where: { centreId: JIH }, _sum: { amountMinor: true } }))
          .then(({ _sum }) => _sum.amountMinor),
      ).toBe(0n)
    })
  })

  describe('the other builders', () => {
    it('a desk draw posts the value to revenue, and 0 posts nothing', async () => {
      const passId = await soldPass()
      const before = await revenue()
      const draw = await post({ kind: 'pass_settlement', entries: deskDrawEntries(passId, USE) })
      expect(await entriesOf(draw)).toEqual({ kind: 'pass_settlement', on: { pass: [USE], revenue: [-USE] } })
      expect(await passBalance(passId)).toBe(157_500)
      expect((await revenue()) - before).toBe(-USE)
      await asJihApp(async (tx) => {
        expect(
          await ledger.post(tx, {
            kind: 'pass_settlement',
            actor: SYSTEM,
            occurredAt: OCCURRED_AT,
            entries: deskDrawEntries(passId, 0),
          }),
        ).toBeNull()
      })
    })

    it('a void moves what is left onto the order, or takes it off revenue for a membership', async () => {
      const passId = await newPass()
      const pass = await soldFor({ kind: 'pass', passId }, 180_000)
      const voidedPass = await post({
        kind: 'order_adjustment',
        entries: voidEntries({ ...pass, holding: { kind: 'pass', passId }, amountMinor: 157_500 }),
      })
      expect(await entriesOf(voidedPass)).toEqual({
        kind: 'order_adjustment',
        on: { pass: [157_500], order: [-157_500] },
      })
      expect(await sumOn({ orderId: pass.orderId })).toBe(-157_500)

      const voucherId = await newVoucher()
      const voucher = await soldFor({ kind: 'gift_voucher', voucherId }, 100_000)
      const voidedVoucher = await post({
        kind: 'order_adjustment',
        entries: voidEntries({ ...voucher, holding: { kind: 'gift_voucher', voucherId }, amountMinor: 100_000 }),
      })
      expect((await entriesOf(voidedVoucher)).on).toEqual({ gift_voucher: [100_000], order: [-100_000] })
      expect(await voucherBalance(voucherId)).toBe(0)

      const membership = await soldFor({ kind: 'membership' }, 480_000)
      const voidedMembership = await post({
        kind: 'order_adjustment',
        entries: voidEntries({ ...membership, holding: { kind: 'membership' }, amountMinor: 200_000 }),
      })
      expect((await entriesOf(voidedMembership)).on).toEqual({ revenue: [200_000], order: [-200_000] })
    })
  })

  describe('reads', () => {
    it('balances are 0 with no entries, and keyed for every id', async () => {
      const passId = await newPass()
      const voucherId = await newVoucher()
      await asJihApp(async (tx) => {
        expect(await ledger.passBalances(tx, [])).toEqual(new Map())
        expect(await ledger.passBalances(tx, [passId])).toEqual(new Map([[passId, 0]]))
        expect(await ledger.voucherBalances(tx, [voucherId])).toEqual(new Map([[voucherId, 0]]))
      })
    })

    it('tenderEntriesOf reads nothing for a booking with neither', async () => {
      const b = await booked(10_000)
      await expect(asJihApp((tx) => ledger.tenderEntriesOf(tx, b.bookingId))).resolves.toEqual({
        passTransactionIds: [],
        passMinor: 0,
        voucherMinor: 0,
        entries: [],
      })
    })

    it("tenderEntriesOf keeps another booking's settlement out, and reads a pass's `c`, not its value", async () => {
      const passId = await soldPass()
      const [mine, other] = [await booked(37_000), await booked(20_000)]
      const posted = await settleByPass(mine, passId, 37_000, USE)
      await settleByPass(other, passId, 20_000, USE)
      await expect(asJihApp((tx) => ledger.tenderEntriesOf(tx, mine.bookingId))).resolves.toEqual({
        passTransactionIds: [posted],
        passMinor: 37_000,
        voucherMinor: 0,
        entries: [
          { account: { kind: 'pass', passId }, amountMinor: USE },
          { account: { kind: 'system', system: 'revenue' }, amountMinor: 14_500 },
          { account: { kind: 'order', orderId: mine.orderId }, amountMinor: -37_000, ...mine.duePart },
        ],
      })
    })

    it('tenderEntriesOf nets voucher money by its refund, wherever the refund went; a cash refund stays out', async () => {
      const voucherId = await soldVoucher()
      const b = await booked(40_000)
      const redeemed = await redeem(voucherId, b, 40_000)
      const cashPayment = await post({
        kind: 'payment',
        entries: paymentEntries({ tender: 'cash', amountMinor: 1_000, roundingMinor: 0 }, [
          { ...b, amountMinor: 1_000 },
        ]),
      })
      /** A refund on the payment of `transactionId`, as T2 and V8 will write it: Dr order, Cr `to`. */
      const refundOf = async (
        transactionId: string,
        tender: 'voucher' | 'cash',
        to: { voucherId: string } | 'cash',
        amountMinor: number,
      ): Promise<void> => {
        const refund = await post({
          kind: 'refund',
          entries: [
            { account: { kind: 'order', orderId: b.orderId }, amountMinor, ...b.duePart },
            {
              account: to === 'cash' ? { kind: 'system', system: 'cash' } : { kind: 'gift_voucher', ...to },
              amountMinor: 0 - amountMinor,
            },
          ],
        })
        await f.inJih(async (tx) => {
          const { id: paymentId } = await tx.payment.create({
            data: {
              centreId: JIH,
              currency: 'CZK',
              customerProfileId: CUSTOMER,
              ledgerTransactionId: transactionId,
              tender,
              ...(tender === 'voucher' ? { giftVoucherId: voucherId } : {}),
              status: 'paid',
              amountMinor,
              paidAt: OCCURRED_AT,
              updatedBy: 'seed',
            },
            select: { id: true },
          })
          await tx.refund.create({
            data: {
              centreId: JIH,
              orderId: b.orderId,
              paymentId,
              bookingId: b.bookingId,
              ledgerTransactionId: refund,
              actorKind: 'system',
              target: 'credit',
              status: 'accepted',
              reason: 'other',
              amountMinor,
              acceptedAt: OCCURRED_AT,
              updatedBy: 'seed',
            },
          })
        })
      }
      await refundOf(redeemed, 'voucher', { voucherId }, 30_000)
      await refundOf(cashPayment, 'cash', 'cash', 1_000)
      const held = await asJihApp((tx) => ledger.tenderEntriesOf(tx, b.bookingId))
      expect(held.voucherMinor).toBe(10_000)
      expect(await voucherBalance(voucherId)).toBe(90_000)
    })

    it('clearCentreLedger leaves no trace of a holding, with or without an order', async () => {
      const passId = await soldPass()
      await post({ kind: 'pass_settlement', entries: deskDrawEntries(passId, USE) })
      await f.inJih(async (tx) => {
        await clearCentreLedger(tx, JIH)
        expect(await tx.ledgerAccount.count({ where: { passId } })).toBe(0)
        expect(await tx.ledgerEntry.count({ where: { centreId: JIH, account: { kind: 'pass' } } })).toBe(0)
      })
      expect(await passBalance(passId)).toBe(0)
    })
  })

  describe('guards and races', () => {
    /** The postings pass; the check PostgreSQL runs at commit refuses them. */
    const refusedAtCommit = (posting: Posting) =>
      expect(
        asJihApp(async (tx) => {
          await ledger.post(tx, { ...posting, actor: SYSTEM, occurredAt: OCCURRED_AT })
          await tx.$executeRaw`SET CONSTRAINTS ALL IMMEDIATE`
        }),
      ).rejects.toThrow(PAST_ZERO)

    it('a pass past zero is refused at commit, and one drawn to exactly zero is not', async () => {
      const passId = await soldPass(10_000)
      await refusedAtCommit({ kind: 'pass_settlement', entries: deskDrawEntries(passId, 10_001) })
      await post({ kind: 'pass_settlement', entries: deskDrawEntries(passId, 10_000) })
      expect(await passBalance(passId)).toBe(0)
    })

    it('a voucher past zero is refused at commit', async () => {
      const voucherId = await soldVoucher(10_000)
      const b = await booked(20_000)
      await refusedAtCommit({
        kind: 'voucher_redeem',
        entries: voucherRedeemEntries(voucherId, [{ ...b, amountMinor: 10_001 }]),
      })
      expect(await voucherBalance(voucherId)).toBe(10_000)
    })

    it('a stale version on a pass account gives 409, and so on a voucher account', async () => {
      const passId = await soldPass()
      const voucherId = await soldVoucher()
      const stalePost = (where: { passId: string } | { giftVoucherId: string }, posting: Posting) =>
        asJihApp((tx) => {
          // Another transaction's bump, landing between this posting's read and its version-checked update.
          const raced = beforeAccountWrite(tx, 'updateMany', async () => {
            const { id } = await tx.ledgerAccount.findFirstOrThrow({ where, select: { id: true } })
            await tx.$executeRaw`UPDATE ledger_account SET version = version + 1 WHERE id = ${id}::uuid`
          })
          return ledger.post(raced, { ...posting, actor: SYSTEM, occurredAt: OCCURRED_AT }).catch((err: unknown) => err)
        })
      const b = await booked(10_000)
      for (const refused of [
        await stalePost({ passId }, { kind: 'pass_settlement', entries: deskDrawEntries(passId, USE) }),
        await stalePost(
          { giftVoucherId: voucherId },
          { kind: 'voucher_redeem', entries: voucherRedeemEntries(voucherId, [{ ...b, amountMinor: 10_000 }]) },
        ),
      ]) {
        expect(refused).toBeInstanceOf(AppException)
        expect((refused as AppException).getStatus()).toBe(HttpStatus.CONFLICT)
        expect((refused as AppException).code).toBe('CONFLICT')
      }
    })

    onPg('two parallel draws on revenue both pass: a system account is never versioned', async () => {
      const passes = [await soldPass(), await soldPass()]
      const before = await revenue()
      const bothRead = barrier(2)
      const draw = (passId: string) =>
        asJihApp((tx) =>
          ledger.post(beforeAccountWrite(tx, 'updateMany', bothRead), {
            kind: 'pass_settlement',
            actor: SYSTEM,
            occurredAt: OCCURRED_AT,
            entries: deskDrawEntries(passId, USE),
          }),
        )
      const posted = await Promise.all(passes.map(draw))
      expect(posted.every((result) => result !== null)).toBe(true)
      expect((await revenue()) - before).toBe(-2 * USE)
    })

    onPg('two parallel draws on one pass account: one wins, the other gets 409', async () => {
      const passId = await soldPass()
      const bothRead = barrier(2)
      const draw = () =>
        asJihApp((tx) =>
          ledger.post(beforeAccountWrite(tx, 'updateMany', bothRead), {
            kind: 'pass_settlement',
            actor: SYSTEM,
            occurredAt: OCCURRED_AT,
            entries: deskDrawEntries(passId, USE),
          }),
        )
      const results = await Promise.allSettled([draw(), draw()])
      expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1)
      const [lost] = results.filter((result) => result.status === 'rejected')
      expect(lost?.reason).toBeInstanceOf(AppException)
      expect((lost?.reason as AppException).getStatus()).toBe(HttpStatus.CONFLICT)
      expect(await passBalance(passId)).toBe(180_000 - USE)
    })

    onPg('two first postings on one pass make one account, and both resolve', async () => {
      const passId = await newPass()
      const orders = [await saleOrder(1_000), await saleOrder(2_000)]
      const bothMissed = barrier(2)
      const results = await Promise.all(
        orders.map((order, index) =>
          asJihApp((tx) =>
            ledger.post(beforeAccountWrite(tx, 'createMany', bothMissed), {
              ...saleEntries({ ...order, holding: { kind: 'pass', passId }, amountMinor: (index + 1) * 1_000 }),
              actor: SYSTEM,
              occurredAt: OCCURRED_AT,
            }),
          ),
        ),
      )
      expect(results.every((result) => result !== null)).toBe(true)
      expect(
        await f.inJih((tx) => tx.ledgerAccount.findMany({ where: { passId }, select: { version: true } })),
      ).toEqual([{ version: 2 }])
      expect(await passBalance(passId)).toBe(3_000)
    })
  })
})
