import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'
import request from 'supertest'

import { CATALOGUE_IDS } from '../../prisma/seed/catalogue.seed'
import { BookingModule } from '../../src/booking/booking.module'
import { BOOKING_PATH, RULES_PATH } from '../../src/booking/config'
import { CatalogueScope } from '../../src/catalogue/catalogue-scope'
import {
  ACTIVITIES_PATH,
  ADD_ONS_PATH,
  ARCHIVE_PATH,
  CATALOGUE_TAG,
  RESOURCES_PATH,
  RESTORE_PATH,
} from '../../src/catalogue/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { ConfigScope } from '../../src/tenancy/config-scope'
import { getAuthHeader } from '../utils/auth.utils'
import { catalogueSpec } from '../utils/catalogue-items.utils'
import { centreUrl } from '../utils/centre.utils'

const ACT = CATALOGUE_IDS.activities
const SQUASH = `/${CATALOGUE_TAG}/${ACTIVITIES_PATH}/${ACT.squash}`
const HRISTE = `/${CATALOGUE_TAG}/${RESOURCES_PATH}/${CATALOGUE_IDS.resources.hriste}`
const BALLS = `/${CATALOGUE_TAG}/${ADD_ONS_PATH}/ca7a0000-0000-4000-8000-000000030002`
const RULES = `/${BOOKING_PATH}/${RULES_PATH}`

/** The advisory locks the request's own backend holds, read inside its transaction. */
interface LockProbe {
  before: number
  after: number
}

/**
 * Review of T2: every activity, resource and add-on write takes the per-centre `pg_advisory_xact_lock` in its request
 * transaction (`CatalogueScope.lock`). The spy wraps the real lock and counts this backend's granted advisory locks in
 * `pg_locks` around it; a write path that skipped the lock records no probe. The booking rules write activities and
 * customer groups too, so their save takes the same lock (customer-booking §5.5, `BookingModule`'s `ConfigScope`).
 */
describe('Catalogue write lock', () => {
  const { ctx, call } = catalogueSpec()
  let probes: LockProbe[]

  beforeEach(() => {
    probes = []
    const txHost = ctx.app.get<TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>>(TransactionHost)
    const held = async () => {
      const [row] = await txHost.tx.$queryRaw<{ held: number }[]>`
        SELECT count(*)::int AS held FROM pg_locks
        WHERE locktype = 'advisory' AND granted AND pid = pg_backend_pid()`
      return row?.held ?? 0
    }
    const probe = (scope: { lock: () => Promise<void> }) => {
      const lock = scope.lock.bind(scope)
      jest.spyOn(scope, 'lock').mockImplementation(async () => {
        const before = await held()
        await lock()
        probes.push({ before, after: await held() })
      })
    }
    probe(ctx.app.get(CatalogueScope))
    probe(ctx.app.select(BookingModule).get(ConfigScope, { strict: true }))
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  it.each([
    ['create an activity', 'post', `/${CATALOGUE_TAG}/${ACTIVITIES_PATH}`, { name: 'Florbal', slotMinutes: 60 }, 201],
    ['update an activity', 'patch', SQUASH, { horizonDays: 21 }, 200],
    ['archive an activity', 'post', `${SQUASH}/${ARCHIVE_PATH}`, undefined, 200],
    ['restore an activity', 'post', `${SQUASH}/${RESTORE_PATH}`, undefined, 200],
    [
      'create a resource',
      'post',
      `/${CATALOGUE_TAG}/${RESOURCES_PATH}`,
      { name: 'Kurt 7', activityIds: [ACT.squash], surface: null, indoor: true, floodlights: false, season: null },
      201,
    ],
    ['update a resource', 'patch', HRISTE, { name: 'Hřiště B' }, 200],
    ['archive a resource', 'post', `${HRISTE}/${ARCHIVE_PATH}`, undefined, 200],
    ['restore a resource', 'post', `${HRISTE}/${RESTORE_PATH}`, undefined, 200],
    [
      'create an add-on',
      'post',
      `${SQUASH}/${ADD_ONS_PATH}`,
      { name: 'Ručník', priceMinor: 3000, unit: 'per_booking', onlineEnabled: false },
      201,
    ],
    ['update an add-on', 'patch', BALLS, { priceMinor: 3500 }, 200],
    ['archive an add-on', 'post', `${BALLS}/${ARCHIVE_PATH}`, undefined, 200],
    ['restore an add-on', 'post', `${BALLS}/${RESTORE_PATH}`, undefined, 200],
  ] as const)('%s takes the advisory lock in its transaction', async (_case, method, path, body, status) => {
    await call(method, path, body === undefined ? {} : { body }).expect(status)
    expect(probes).toEqual([{ before: 0, after: 1 }])
  })

  it('a booking rules save takes the advisory lock in its transaction', async () => {
    await request(ctx.app.getHttpServer())
      .put(centreUrl('jih', RULES))
      .set(getAuthHeader('test-centre-admin'))
      .send({
        holdMinutes: 20,
        payLater: { activityIds: [ACT.tenis], groupIds: [] },
        cancellation: { refundTarget: 'credit', tiers: [], noShow: { feeKind: 'percent', feeValue: 0 } },
        lateCancel: { count: 0, periodDays: 90, depositMinor: 0 },
      })
      .expect(200)
    expect(probes).toEqual([{ before: 0, after: 1 }])
  })

  it('reads take no lock', async () => {
    await call('get', `/${CATALOGUE_TAG}/${ACTIVITIES_PATH}`).expect(200)
    await call('get', `/${CATALOGUE_TAG}/${RESOURCES_PATH}`).expect(200)
    await call('get', `${SQUASH}/${ADD_ONS_PATH}`).expect(200)
    await call('get', RULES).expect(200)
    expect(probes).toEqual([])
  })
})
