import { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { seedCatalogue } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { seedIdentities } from '../../prisma/seed/identities.seed'
import { seedPricing } from '../../prisma/seed/pricing.seed'
import { BookingModule } from '../../src/booking/booking.module'
import { BOOKING_PATH, RULES_PATH } from '../../src/booking/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { ConfigScope } from '../../src/tenancy/config-scope'
import { createTestApp } from '../create-app'
import { readPgSmokeRun } from '../pg-db'
import { getAuthHeader } from '../utils/auth.utils'
import { centreUrl, inCentre, seedTestCentres } from '../utils/centre.utils'

const JIH = CENTRE_IDS.jih
const RULES = `/${BOOKING_PATH}/${RULES_PATH}`
const CONFLICT = {
  statusCode: 409,
  code: 'CONFLICT',
  message: 'The booking rules were saved concurrently; reload and try again.',
}

/** The default rules with `noShowMinor` as a fixed no-show fee: each save is a new policy version and nothing else. */
const bodyWithNoShow = (noShowMinor: number) => ({
  holdMinutes: 15,
  payLater: { activityIds: [], groupIds: [] },
  cancellation: { refundTarget: 'credit', tiers: [], noShow: { feeKind: 'fixed', feeValue: noShowMinor } },
  lateCancel: { count: 0, periodDays: 90, depositMinor: 0 },
  courtLimit: { centre: 4, groups: [] },
})

/**
 * Review of T4 (M1) on the real PostgreSQL: parallel saves of the booking rules on concurrent connections end with
 * exactly one current cancellation policy and one linear supersedes chain. With the configuration lock they serialise;
 * without it the partial unique `booking_cancellation_policy_one_current` is the guarantee, mapped to 409 CONFLICT
 * where the policy is written. PGlite (one connection) cannot race.
 */
describe('Booking rules concurrency on real PostgreSQL', () => {
  if (!readPgSmokeRun()) throw new Error('test/pg/ runs only under `npm run test:e2e:pg`.')

  let app: INestApplication
  let db: ExtendedPrismaClient
  let basePolicyId: string

  const save = (noShowMinor: number) =>
    request(app.getHttpServer())
      .put(centreUrl('jih', RULES))
      .set(getAuthHeader('test-centre-admin'))
      .send(bodyWithNoShow(noShowMinor))

  const policies = () =>
    inCentre(db, JIH, (tx) =>
      tx.cancellationPolicy.findMany({
        where: { centreId: JIH },
        select: { id: true, supersedesId: true, archivedAt: true },
      }),
    )

  /** One current version, every other one superseded exactly once, all on one chain back to the base version. */
  const expectOneChain = async (length: number) => {
    const rows = await policies()
    const current = rows.filter((row) => row.archivedAt === null)
    expect(current).toHaveLength(1)
    const byId = new Map(rows.map((row) => [row.id, row]))
    const chain: string[] = []
    for (let row = current[0]; row; row = row.supersedesId ? byId.get(row.supersedesId) : undefined) chain.push(row.id)
    expect(chain).toHaveLength(rows.length)
    expect(chain).toHaveLength(length)
    expect(chain.at(-1)).toBe(basePolicyId)
  }

  beforeAll(async () => {
    app = await createTestApp()
    db = await seedTestCentres(app)
    await seedIdentities(db)
    await seedCatalogue(db)
    await seedPricing(db)
    basePolicyId = (
      await inCentre(db, JIH, (tx) =>
        tx.cancellationPolicy.findFirstOrThrow({ where: { centreId: JIH, archivedAt: null }, select: { id: true } }),
      )
    ).id
  })

  beforeEach(async () => {
    await inCentre(db, JIH, async (tx) => {
      const others = { centreId: JIH, id: { not: basePolicyId } }
      await tx.cancellationTier.deleteMany({ where: { centreId: JIH, policyId: { not: basePolicyId } } })
      await tx.cancellationPolicy.updateMany({ where: others, data: { supersedesId: null } })
      await tx.cancellationPolicy.deleteMany({ where: others })
      await tx.cancellationPolicy.update({ where: { id: basePolicyId }, data: { archivedAt: null } })
      await tx.auditLogEntry.deleteMany({ where: { centreId: JIH } })
    })
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  afterAll(async () => {
    await app.close()
  })

  it('two parallel saves under the lock: both 200, one after the other on one chain', async () => {
    const responses = await Promise.all([save(10_000), save(20_000)])
    expect(responses.map((res) => res.status)).toEqual([200, 200])
    await expectOneChain(3)
  })

  it('two parallel saves past a skipped lock: the partial unique leaves one current version, the loser 409', async () => {
    jest.spyOn(app.select(BookingModule).get(ConfigScope, { strict: true }), 'lock').mockResolvedValue()
    const responses = await Promise.all([save(10_000), save(20_000)])
    const won = responses.filter((res) => res.status === 200)
    const lost = responses.filter((res) => res.status !== 200)
    // Both read the base version before either committed (the usual case) → one 409; else they ran one after the other.
    for (const res of lost) expect({ status: res.status, body: res.body }).toEqual({ status: 409, body: CONFLICT })
    expect(won.length).toBeGreaterThanOrEqual(1)
    await expectOneChain(1 + won.length)
  })
})
