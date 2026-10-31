import { INestApplication } from '@nestjs/common'

import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { readPgSmokeRun } from '../pg-db'
import { checkoutOf, createCode, NOW } from '../products/code-fixtures'
import { inCentre } from '../utils/centre.utils'
import { freezeDate } from '../utils/clock.utils'
import { bookingSpecApp, freeTheCourts, JIH } from '../utils/my-bookings.utils'

/**
 * Passes design §2.5, §8.6 on the real PostgreSQL: two orders with the last use of a code on concurrent connections. The
 * `version` read at the check gives it to one, and the other rolls back whole. PGlite (one connection) cannot race.
 */
describe('The last use of a discount code on real PostgreSQL', () => {
  if (!readPgSmokeRun()) throw new Error('test/pg/ runs only under `npm run test:e2e:pg`.')

  let app: INestApplication
  let db: ExtendedPrismaClient

  beforeAll(async () => {
    ;({ app, db } = await bookingSpecApp())
    await inCentre(db, JIH, async (tx) => {
      await freeTheCourts(tx)
      await tx.customerProfile.update({ where: { id: PEOPLE_IDS.jihWatch }, data: { trustedPayLater: true } })
    })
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

  it('goes to one order; the other is refused, with no redemption and still held', async () => {
    const { code, id } = await createCode(app, { kind: 'percent', value: 2000, maxUses: 1 })
    const buyers = [
      { checkout: checkoutOf(app, 'test-customer'), court: 2 },
      { checkout: checkoutOf(app, 'test-customer-watch'), court: 3 },
    ]
    const orders = await Promise.all(
      buyers.map(async ({ checkout, court }) => {
        const priced = await checkout.price([court], code).expect(200)
        const held = await checkout.hold([court])
        return {
          checkout,
          ...held,
          fingerprint: priced.body.fingerprint as string,
          remainderMinor: priced.body.remainderMinor as number,
        }
      }),
    )

    const answers = await Promise.all(
      orders.map(({ checkout, orderId, fingerprint, remainderMinor }) =>
        checkout.confirm(orderId, fingerprint, code, remainderMinor),
      ),
    )

    expect(answers.map((res) => res.status).sort()).toEqual([200, 409])
    const loser = answers.find((res) => res.status === 409)
    expect(['CONFLICT', 'CODE_USED_UP']).toContain(loser?.body.code)
    const { redemptions, lost } = await inCentre(db, JIH, async (tx) => ({
      redemptions: await tx.discountCodeRedemption.count({ where: { discountCodeId: id } }),
      lost: await tx.booking.count({
        where: { id: { in: orders.flatMap((order) => order.bookingIds) }, status: 'held' },
      }),
    }))
    expect({ redemptions, lost }).toEqual({ redemptions: 1, lost: 1 })
  })

  it('a wrong code on a refused route commits its failure on its own connection, as `bts_app`', async () => {
    const before = await inCentre(db, JIH, (tx) => tx.codeAttempt.count({ where: { centreId: JIH } }))
    const res = await checkoutOf(app).price([2], 'NEEXISTUJE-000000000')
    expect(res.body.code).toBe('CODE_NOT_VALID')
    expect(await inCentre(db, JIH, (tx) => tx.codeAttempt.count({ where: { centreId: JIH } }))).toBe(before + 1)
  })
})
