import { HttpStatus } from '@nestjs/common'

import { AppException } from '../../src/common/exceptions/app.exception'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { cashRoundingUnit, roundCash } from '../../src/sales/ledger/cash-rounding'
import { LedgerService } from '../../src/sales/ledger/ledger.service'
import { adjustmentEntries, postLedger, writeDownOf } from '../../src/sales/ledger/posting'
import { asApp, OwnerTx } from '../utils/centre.utils'
import { JIH, lineOf, OrderFixtures, orderFixtures } from './order-fixtures'

const SYSTEM = { kind: 'system', staffId: null } as const
const OCCURRED_AT = new Date('2042-03-01T10:00:00Z')

const balance = (tx: OwnerTx, kind: 'revenue' | 'cash') =>
  tx.ledgerEntry.aggregate({ where: { account: { kind } }, _sum: { amountMinor: true } })

/**
 * Payments design §5.1: `post` and its guards, as the runtime role. This suite also runs on real PostgreSQL
 * (`jest-e2e-pg.json`), where only a second connection can show that two payments never contend for `revenue`.
 */
describe('LedgerService (payments T1)', () => {
  let f: OrderFixtures
  let ledger: LedgerService
  let db: ExtendedPrismaClient

  beforeAll(async () => {
    f = await orderFixtures()
    db = f.db
    ledger = f.app.get(LedgerService)
  })

  afterAll(async () => {
    await f.app.close()
  })

  const courtTime = (id: string) => [lineOf(id, 'court_time', 30_000)]
  const partOf = (orderId: string) =>
    f.inJih((tx) => tx.orderDuePart.findFirstOrThrow({ where: { orderId }, select: { id: true } }))
  const asJihApp = <T>(fn: (tx: OwnerTx) => Promise<T>) => asApp(db, JIH, fn)

  describe('post', () => {
    it('refuses an unbalanced set before the database: no row is written', async () => {
      await asJihApp(async (tx) => {
        const before = await tx.ledgerTransaction.count()
        await expect(
          ledger.post(tx, {
            kind: 'order_adjustment',
            actor: SYSTEM,
            occurredAt: OCCURRED_AT,
            entries: [
              { account: { kind: 'system', system: 'revenue' }, amountMinor: 100 },
              { account: { kind: 'system', system: 'cash' }, amountMinor: -99 },
            ],
          }),
        ).rejects.toThrow('A ledger transaction must sum to zero; this one sums to 1.')
        expect(await tx.ledgerTransaction.count()).toBe(before)
      })
    })

    it('refuses an amount that is not a safe integer', async () => {
      await asJihApp((tx) =>
        expect(
          ledger.post(tx, {
            kind: 'order_adjustment',
            actor: SYSTEM,
            occurredAt: OCCURRED_AT,
            entries: [{ account: { kind: 'system', system: 'revenue' }, amountMinor: 0.5 }],
          }),
        ).rejects.toThrow('A ledger amount is a safe integer of minor units.'),
      )
    })

    it('returns null and writes nothing when every amount is 0', async () => {
      await asJihApp(async (tx) => {
        const before = await tx.ledgerTransaction.count()
        const posted = await ledger.post(tx, {
          kind: 'order_adjustment',
          actor: SYSTEM,
          occurredAt: OCCURRED_AT,
          entries: [
            { account: { kind: 'system', system: 'revenue' }, amountMinor: 0 },
            { account: { kind: 'system', system: 'cash' }, amountMinor: 0 },
          ],
        })
        expect(posted).toBeNull()
        expect(await tx.ledgerTransaction.count()).toBe(before)
      })
    })

    it('leaves out a zero entry of a balanced set: the amount CHECK never sees it', async () => {
      const posted = await asJihApp((tx) =>
        ledger.post(tx, {
          kind: 'order_adjustment',
          actor: SYSTEM,
          occurredAt: OCCURRED_AT,
          entries: [
            { account: { kind: 'system', system: 'revenue' }, amountMinor: 500 },
            { account: { kind: 'system', system: 'write_off' }, amountMinor: 0 },
            { account: { kind: 'system', system: 'cash' }, amountMinor: -500 },
          ],
        }),
      )
      const entries = await f.inJih((tx) =>
        tx.ledgerEntry.count({ where: { transactionId: posted?.transactionId ?? '' } }),
      )
      expect(entries).toBe(2)
    })

    it('creates an account once per owner, with the centre and its currency, and names who posted', async () => {
      const { orderId } = await f.confirmedBooking(2, 9, courtTime)
      const { id: orderDuePartId } = await partOf(orderId)
      const posted = await asJihApp(async (tx) => {
        await postLedger(tx, {
          kind: 'order_adjustment',
          actor: SYSTEM,
          occurredAt: OCCURRED_AT,
          entries: adjustmentEntries(orderId, { orderDuePartId, bookingId: null }, 100),
        })
        return postLedger(tx, {
          kind: 'order_adjustment',
          actor: SYSTEM,
          occurredAt: OCCURRED_AT,
          entries: adjustmentEntries(orderId, { orderDuePartId, bookingId: null }, -100),
        })
      })
      const { accounts, transaction } = await f.inJih(async (tx) => ({
        accounts: await tx.ledgerAccount.findMany({ where: { orderId }, select: { currency: true, centreId: true } }),
        transaction: await tx.ledgerTransaction.findUniqueOrThrow({
          where: { id: posted?.transactionId ?? '' },
          select: { actorKind: true, actorStaffId: true, currency: true, occurredAt: true },
        }),
      }))
      expect(accounts).toEqual([{ currency: 'CZK', centreId: JIH }])
      expect(transaction).toEqual({
        actorKind: 'system',
        actorStaffId: null,
        currency: 'CZK',
        occurredAt: OCCURRED_AT,
      })
    })

    it('bumps the version of an order account, and of no system or provider account', async () => {
      const { orderId } = await f.confirmedBooking(3, 9, courtTime)
      const { id: orderDuePartId } = await partOf(orderId)
      const versions = () =>
        f.inJih(async (tx) => ({
          order: (await tx.ledgerAccount.findFirstOrThrow({ where: { orderId } })).version,
          revenue: (await tx.ledgerAccount.findFirstOrThrow({ where: { kind: 'revenue', centreId: JIH } })).version,
        }))
      const before = await versions()
      await asJihApp((tx) =>
        ledger.post(tx, {
          kind: 'order_adjustment',
          actor: SYSTEM,
          occurredAt: OCCURRED_AT,
          entries: adjustmentEntries(orderId, { orderDuePartId, bookingId: null }, 700),
        }),
      )
      expect(await versions()).toEqual({ order: before.order + 1, revenue: 0 })
    })

    it("gives the caller's 409 CONFLICT on a stale owner version", async () => {
      const { orderId } = await f.confirmedBooking(4, 9, courtTime)
      const { id: orderDuePartId } = await partOf(orderId)
      const refused = await asJihApp(async (tx) => {
        // Another transaction's bump, landing between this posting's read and its version-checked update.
        const racing = new Proxy(tx.ledgerAccount, {
          get(target, property, receiver) {
            if (property !== 'updateMany') return Reflect.get(target, property, receiver) as unknown
            return async (args: Parameters<typeof tx.ledgerAccount.updateMany>[0]) => {
              await tx.$executeRaw`UPDATE ledger_account SET version = version + 1 WHERE order_id = ${orderId}::uuid`
              return target.updateMany(args)
            }
          },
        })
        const stale = new Proxy(tx, {
          get: (target, property, receiver) =>
            property === 'ledgerAccount' ? racing : (Reflect.get(target, property, receiver) as unknown),
        })
        return ledger
          .post(stale, {
            kind: 'order_adjustment',
            actor: SYSTEM,
            occurredAt: OCCURRED_AT,
            entries: adjustmentEntries(orderId, { orderDuePartId, bookingId: null }, 100),
          })
          .catch((err: unknown) => err)
      })
      expect(refused).toBeInstanceOf(AppException)
      expect((refused as AppException).getStatus()).toBe(HttpStatus.CONFLICT)
      expect((refused as AppException).code).toBe('CONFLICT')
    })

    it('two parallel postings on revenue both pass: a system account is never versioned', async () => {
      const first = await f.confirmedBooking(5, 9, courtTime)
      const second = await f.confirmedBooking(5, 11, courtTime)
      const before = await f.inJih((tx) => balance(tx, 'revenue'))
      const part1 = await partOf(first.orderId)
      const part2 = await partOf(second.orderId)
      const post = (orderId: string, orderDuePartId: string) =>
        asJihApp((tx) =>
          ledger.post(tx, {
            kind: 'order_adjustment',
            actor: SYSTEM,
            occurredAt: OCCURRED_AT,
            entries: adjustmentEntries(orderId, { orderDuePartId, bookingId: null }, 1_000),
          }),
        )
      const posted = await Promise.all([post(first.orderId, part1.id), post(second.orderId, part2.id)])
      expect(posted.every((result) => result !== null)).toBe(true)
      const after = await f.inJih((tx) => balance(tx, 'revenue'))
      expect(after._sum.amountMinor).toBe((before._sum.amountMinor ?? 0n) - 2_000n)
    })
  })

  describe('outstandingRows', () => {
    it('groups what is left per part and booking, due or not, by order or by payer; a paid booking has no row', async () => {
      const unpaid = await f.confirmedBooking(6, 9, courtTime)
      const paid = await f.confirmedBooking(6, 11, courtTime, { paid: true })
      const part = await partOf(unpaid.orderId)
      const byOrder = await asJihApp((tx) => ledger.outstandingRows(tx, { orderIds: [unpaid.orderId, paid.orderId] }))
      expect(byOrder).toEqual([
        {
          orderId: unpaid.orderId,
          duePartId: part.id,
          bookingId: unpaid.bookingId,
          outstandingMinor: 30_000,
        },
      ])
      const { customerProfileId } = await f.inJih((tx) =>
        tx.order.findUniqueOrThrow({ where: { id: unpaid.orderId }, select: { customerProfileId: true } }),
      )
      const byProfile = await asJihApp((tx) => ledger.outstandingRows(tx, { profileId: customerProfileId }))
      expect(byProfile).toContainEqual(byOrder[0])
      expect(byProfile.map((row) => row.bookingId)).not.toContain(paid.bookingId)
    })
  })

  describe('pure rules', () => {
    it('writeDownOf: order after = D and revenue kept = F, a fixed fee above the total included (§2.3)', () => {
      const cases = [
        { totalMinor: 30_000, settled: 0, refundMinor: 0, feeMinor: 0 },
        { totalMinor: 30_000, settled: 0, refundMinor: 0, feeMinor: 15_000 },
        { totalMinor: 30_000, settled: 30_000, refundMinor: 0, feeMinor: 30_000 },
        { totalMinor: 30_000, settled: 30_000, refundMinor: 15_000, feeMinor: 15_000 },
        { totalMinor: 30_000, settled: 10_000, refundMinor: 0, feeMinor: 15_000 },
        { totalMinor: 10_000, settled: 10_000, refundMinor: 0, feeMinor: 15_000 },
      ]
      for (const { totalMinor, settled, refundMinor, feeMinor } of cases) {
        const { writeDownMinor, debtMinor } = writeDownOf({
          totalMinor,
          settledMinor: settled - refundMinor,
          refundMinor,
          feeMinor,
        })
        expect(debtMinor).toBe(feeMinor - Math.min(feeMinor, settled))
        expect(totalMinor - settled + refundMinor - writeDownMinor + debtMinor).toBe(debtMinor)
        expect(totalMinor - writeDownMinor + debtMinor).toBe(feeMinor)
      }
    })

    it('rounds cash half up to the crown at CZK, not at all at EUR, with the signed difference (§2.11)', () => {
      expect(cashRoundingUnit('CZK')).toBe(100)
      expect(cashRoundingUnit('EUR')).toBe(1)
      expect(roundCash(37_049, 'CZK')).toEqual({ amountMinor: 37_000, roundingMinor: -49 })
      expect(roundCash(37_050, 'CZK')).toEqual({ amountMinor: 37_100, roundingMinor: 50 })
      expect(roundCash(37_000, 'CZK')).toEqual({ amountMinor: 37_000, roundingMinor: 0 })
      expect(roundCash(1_234, 'EUR')).toEqual({ amountMinor: 1_234, roundingMinor: 0 })
    })
  })
})
