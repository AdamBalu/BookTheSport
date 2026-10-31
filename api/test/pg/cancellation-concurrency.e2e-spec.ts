import { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { CANCEL_PATH, MY_BOOKINGS_PATH } from '../../src/booking/config'
import { addDays, todayIn } from '../../src/catalogue/availability/local-time'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { readPgSmokeRun } from '../pg-db'
import { getAuthHeader } from '../utils/auth.utils'
import { jihAt, PRAGUE } from '../utils/booking.utils'
import { centreUrl, inCentre, OwnerTx } from '../utils/centre.utils'
import { clearCentreLedger } from '../utils/ledger.utils'
import { bookingSpecApp, freeTheCourts, JIH, JIH_TIERS, ownerOrder, setJihTiers } from '../utils/my-bookings.utils'

const ROUNDS = 3

/**
 * Design §18.5 on the real PostgreSQL (review of 2c02407): two courts of one order cancelled at the same moment. The
 * order row lock makes them run one after the other, so the last one closes a fee-free order and two late fees get
 * their own due-part `seq` (no unique violation). PGlite (one connection) cannot race.
 */
describe('Cancellation concurrency on real PostgreSQL (§18.5)', () => {
  if (!readPgSmokeRun()) throw new Error('test/pg/ runs only under `npm run test:e2e:pg`.')

  let app: INestApplication
  let db: ExtendedPrismaClient
  const onJih = <T>(fn: (tx: OwnerTx) => Promise<T>): Promise<T> => inCentre(db, JIH, fn)
  /** Five days ahead at jih: inside every horizon, more than a day before the start. */
  const day = addDays(todayIn(PRAGUE), 5)

  const cancel = (id: string, expectedFeeMinor: number) =>
    request(app.getHttpServer())
      .post(centreUrl('jih', `/${MY_BOOKINGS_PATH}/${id}/${CANCEL_PATH}`))
      .set(getAuthHeader('test-customer'))
      .send({ expectedFeeMinor })
  /** A two-court order at `time` on Kurt 1 and 2, then both courts cancelled in parallel. */
  const raceTwoCourts = async (time: string, expectedFeeMinor: number) => {
    const { orderId, bookingIds } = await onJih((tx) =>
      ownerOrder(tx, {
        profileId: PEOPLE_IDS.jihCustomer,
        courts: [1, 2],
        startsAt: jihAt(day, time),
        endsAt: jihAt(day, `${String(Number(time.slice(0, 2)) + 1)}:00`),
        lineMinor: 32000,
      }),
    )
    const results = await Promise.all(bookingIds.map((id) => cancel(id, expectedFeeMinor)))
    expect(results.map((res) => ({ status: res.status, code: (res.body as { code?: string }).code }))).toEqual([
      { status: 200, code: undefined },
      { status: 200, code: undefined },
    ])
    return onJih((tx) =>
      tx.order.findUniqueOrThrow({
        where: { id: orderId },
        select: {
          status: true,
          bookings: { select: { status: true } },
          dueParts: { select: { seq: true, purpose: true, amountMinor: true }, orderBy: { seq: 'asc' } },
        },
      }),
    )
  }

  beforeAll(async () => {
    ;({ app, db } = await bookingSpecApp())
  })

  afterEach(async () => {
    await onJih(async (tx) => {
      await freeTheCourts(tx)
      await clearCentreLedger(tx, JIH)
      await tx.orderDuePart.deleteMany({ where: { centreId: JIH, purpose: 'fee' } })
    })
  })

  afterAll(async () => {
    await onJih((tx) =>
      setJihTiers(
        tx,
        JIH_TIERS.filter((tier) => tier.noShow),
      ),
    )
    await app.close()
  })

  it('closes a fee-free order once both courts are cancelled in parallel', async () => {
    await onJih((tx) =>
      setJihTiers(
        tx,
        JIH_TIERS.filter((tier) => tier.noShow),
      ),
    )
    for (let round = 0; round < ROUNDS; round++) {
      const order = await raceTwoCourts(`${String(10 + round)}:00`, 0)
      expect(order).toEqual({
        status: 'cancelled',
        bookings: [{ status: 'cancelled' }, { status: 'cancelled' }],
        dueParts: [{ seq: 1, purpose: 'charge', amountMinor: 64000 }],
      })
    }
  })

  it('gives two parallel late fees their own due part (no seq collision), the order stays open', async () => {
    // Fifteen days of 25 %: both cancellations are late, 8 000 each.
    await onJih((tx) =>
      setJihTiers(tx, [
        { beforeStart: 15, beforeStartUnit: 'days', feeKind: 'percent', feeValue: 2500, noShow: false },
        ...JIH_TIERS.filter((tier) => tier.noShow),
      ]),
    )
    for (let round = 0; round < ROUNDS; round++) {
      const order = await raceTwoCourts(`${String(15 + round)}:00`, 8000)
      expect(order).toEqual({
        status: 'open',
        bookings: [{ status: 'cancelled' }, { status: 'cancelled' }],
        dueParts: [
          { seq: 1, purpose: 'charge', amountMinor: 64000 },
          { seq: 2, purpose: 'fee', amountMinor: 8000 },
          { seq: 3, purpose: 'fee', amountMinor: 8000 },
        ],
      })
    }
  })
})
