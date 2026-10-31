import { INestApplication } from '@nestjs/common'

import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { readPgSmokeRun } from '../pg-db'
import { NOW } from '../products/code-fixtures'
import { PriceBody, tenderFixtures } from '../products/tender-fixtures'
import { inCentre } from '../utils/centre.utils'
import { freezeDate } from '../utils/clock.utils'
import { bookingSpecApp, freeTheCourts, JIH } from '../utils/my-bookings.utils'

/**
 * Passes design §8.6, §14 on the real PostgreSQL: two orders, what is left is enough for one. One wins, the other answers
 * 409 and rolls back whole; what is left is never below 0. PGlite (one connection) cannot race.
 */
describe('Parallel tenders on real PostgreSQL', () => {
  if (!readPgSmokeRun()) throw new Error('test/pg/ runs only under `npm run test:e2e:pg`.')

  let app: INestApplication
  let db: ExtendedPrismaClient
  let f: ReturnType<typeof tenderFixtures>

  /** Two tabs of one customer: each priced and held its own court as shown, then both confirm at once. */
  const race = async (choice: { passId?: string; voucherCode?: string }) => {
    const as = f.as('test-customer')
    const orders = []
    for (const n of [2, 3]) {
      const priced = (await as.price([{ n }], choice).expect(200)).body as PriceBody
      const held = await as.hold([{ n }])
      orders.push({ ...held, priced })
    }
    const answers = await Promise.all(
      orders.map(({ orderId, priced }) =>
        as.confirm(orderId, {
          remainder: 'none',
          expectedFingerprint: priced.fingerprint,
          expectedRemainderMinor: 0,
          ...(choice.voucherCode === undefined ? {} : { voucherCode: choice.voucherCode }),
          ...(choice.passId === undefined ? {} : { pass: { passId: choice.passId, expectedUses: 1 } }),
        }),
      ),
    )
    return { orders, statuses: answers.map((answer) => answer.status).sort((a, b) => a - b) }
  }

  beforeAll(async () => {
    ;({ app, db } = await bookingSpecApp())
    f = tenderFixtures(app, db)
    await f.completeCompany()
  })

  beforeEach(async () => {
    freezeDate(NOW)
    await inCentre(db, JIH, freeTheCourts)
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  afterAll(async () => {
    await app.close()
  })

  it('one use left: one order draws it; the other is refused, still held, with no entries', async () => {
    const passId = await f.passOf(await f.mix8(), PEOPLE_IDS.jihCustomer)
    const allowance = await f.onJih((tx) =>
      tx.passAllowance.findFirstOrThrow({
        where: { passId, usesGranted: 5 },
        select: { id: true },
      }),
    )
    await f.onJih((tx) =>
      tx.passUse.create({
        data: {
          centreId: JIH,
          allowanceId: allowance.id,
          actorKind: 'system',
          kind: 'adjustment',
          delta: -4,
          reason: 'recording_error',
        },
      }),
    )
    const { orders, statuses } = await race({ passId })
    expect(statuses).toEqual([200, 409])
    const state = await f.onJih(async (tx) => ({
      uses: await tx.passUse.aggregate({ where: { allowanceId: allowance.id }, _sum: { delta: true } }),
      settlements: await tx.ledgerTransaction.count({
        where: {
          kind: 'pass_settlement',
          entries: { some: { bookingId: { in: orders.flatMap((order) => order.bookingIds) } } },
        },
      }),
      held: await tx.booking.count({
        where: { id: { in: orders.flatMap((order) => order.bookingIds) }, status: 'held' },
      }),
    }))
    expect({ left: 5 + (state.uses._sum.delta ?? 0), settlements: state.settlements, held: state.held }).toEqual({
      left: 0,
      settlements: 1,
      held: 1,
    })
  })

  it('a voucher with value for one: one pays; the other is refused, and the value never goes past zero', async () => {
    const code = 'AAAA-BBBB-CCCC-9001'
    const voucherId = await f.voucherOf(
      await f.voucher({ priceMinor: 22_000, voucherValueMinor: 22_000 }),
      PEOPLE_IDS.jihCustomer,
      code,
    )
    const { statuses } = await race({ voucherCode: code })
    expect(statuses).toEqual([200, 409])
    const state = await f.onJih(async (tx) => ({
      payments: await tx.payment.count({ where: { giftVoucherId: voucherId, status: 'paid' } }),
      balance: await tx.ledgerEntry.aggregate({
        where: { account: { giftVoucherId: voucherId } },
        _sum: { amountMinor: true },
      }),
    }))
    expect({ payments: state.payments, balance: state.balance._sum.amountMinor }).toEqual({ payments: 1, balance: 0n })
  })
})
