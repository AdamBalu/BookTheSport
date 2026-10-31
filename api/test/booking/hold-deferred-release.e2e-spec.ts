import { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { CATALOGUE_IDS, seedCatalogue } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { seedIdentities, TestUsername } from '../../prisma/seed/identities.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { PRICING_IDS, seedPricing } from '../../prisma/seed/pricing.seed'
import { DEFERRED_RELEASE_MS } from '../../src/booking/bookings/bookings.service'
import { HoldExpiryService } from '../../src/booking/bookings/hold-expiry.service'
import {
  BOOKINGS_PATH,
  CONFIRM_PATH,
  DEFERRED_RELEASE_PATH,
  HOLD_PATH,
  MY_BOOKINGS_PATH,
  ORDERS_PATH,
} from '../../src/booking/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { TenantDb } from '../../src/tenancy/tenant-db.service'
import { createTestApp } from '../create-app'
import { getAuthHeader } from '../utils/auth.utils'
import { jihAt } from '../utils/booking.utils'
import { centreUrl, inCentre, OwnerTx, seedTestCentres } from '../utils/centre.utils'
import { freezeDate } from '../utils/clock.utils'
import { expectSignedIn } from '../utils/security.utils'

const JIH = CENTRE_IDS.jih
const ACT = CATALOGUE_IDS.activities
const court = (n: number) => `ca7a0000-0000-4000-8000-0000000${String(20000 + n)}`
const NOW = '2026-11-10T09:00:00.000Z'
const D = '2026-11-12'
const MINUTE = 60_000
/** The seeded hold time. */
const ORIGINAL = new Date(Date.parse(NOW) + 15 * MINUTE)
const after = (ms: number) => new Date(Date.parse(NOW) + ms).toISOString()
const squash = (resources: number[], time = '19:00') => ({
  activityId: ACT.squash,
  resourceIds: resources.map(court),
  startsAt: jihAt(D, time).toISOString(),
  minutes: 60,
})
const order = (id: string) => `/${BOOKINGS_PATH}/${ORDERS_PATH}/${id}`

/**
 * A checkout page going away (`pagehide`, a reload or a closed tab) ends its hold only if the page does not come back
 * within `DEFERRED_RELEASE_MS`. Everything after that is the stale-hold logic; an explicit release stays immediate.
 */
describe('Deferred release of a hold', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient

  const onJih = <T>(fn: (tx: OwnerTx) => Promise<T>): Promise<T> => inCentre(db, JIH, fn)
  const url = (path: string) => centreUrl('jih', path)
  const as = (identity: TestUsername) => getAuthHeader(identity)
  const hold = (identity: TestUsername, body: object) =>
    request(app.getHttpServer())
      .post(url(`/${BOOKINGS_PATH}`))
      .set(as(identity))
      .send(body)
  const held = async (identity: TestUsername, body: object) => {
    const res = await hold(identity, body).expect(201)
    return res.body as { orderId: string; bookings: { id: string }[]; price: { fingerprint: string } }
  }
  const leave = (identity: TestUsername, orderId: string) =>
    request(app.getHttpServer())
      .post(url(`${order(orderId)}/${HOLD_PATH}/${DEFERRED_RELEASE_PATH}`))
      .set(as(identity))
  const read = (identity: TestUsername, orderId: string) =>
    request(app.getHttpServer())
      .get(url(order(orderId)))
      .set(as(identity))
  const release = (identity: TestUsername, orderId: string) =>
    request(app.getHttpServer())
      .delete(url(`${order(orderId)}/${HOLD_PATH}`))
      .set(as(identity))
  const confirm = (identity: TestUsername, orderId: string, fingerprint: string) =>
    request(app.getHttpServer())
      .post(url(`${order(orderId)}/${CONFIRM_PATH}`))
      .set(as(identity))
      .send({ remainder: 'pay_later', addOns: [], expectedFingerprint: fingerprint, acceptTermsVersion: null })
  const rowsOf = (orderId: string) =>
    onJih((tx) =>
      tx.booking.findMany({
        where: { orderId },
        select: {
          status: true,
          holdExpiresAt: true,
          originalHoldExpiresAt: true,
          version: true,
          order: { select: { status: true } },
          events: { select: { kind: true, actorKind: true }, orderBy: { id: 'asc' } },
        },
      }),
    )
  const sweep = (now: string) =>
    app
      .get(TenantDb)
      .run(JIH, (tx) =>
        app.get(HoldExpiryService).expireBatch(tx, { id: JIH, timezone: 'Europe/Prague' }, new Date(now), 200),
      )
  const outbox = () => onJih((tx) => tx.notificationOutbox.findMany({ where: { centreId: JIH } }))

  beforeAll(async () => {
    app = await createTestApp()
    db = await seedTestCentres(app)
    await seedIdentities(db)
    await seedCatalogue(db)
    await seedPricing(db)
    await onJih(async (tx) => {
      await tx.customerGroup.update({ where: { id: PRICING_IDS.groups.clenove }, data: { payLaterAllowed: true } })
      await tx.customerProfile.update({ where: { id: PEOPLE_IDS.jihTrusted }, data: { trustedPayLater: true } })
    })
  })

  beforeEach(() => {
    freezeDate(NOW)
  })

  afterEach(async () => {
    jest.useRealTimers()
    await onJih(async (tx) => {
      await tx.booking.updateMany({
        where: { status: { notIn: ['cancelled', 'expired'] } },
        data: { status: 'cancelled', holdExpiresAt: null, originalHoldExpiresAt: null },
      })
      await tx.notificationOutbox.deleteMany()
    })
  })

  afterAll(async () => {
    await app.close()
  })

  it('401 without a token and with a garbage token', async () => {
    await expectSignedIn(app, 'post', url(`${order(court(1))}/${HOLD_PATH}/${DEFERRED_RELEASE_PATH}`))
  })

  it('a return inside the delay keeps the original expiry and countdown, on every court', async () => {
    const { orderId } = await held('test-customer', squash([1, 2]))
    await leave('test-customer', orderId).expect(204)
    for (const row of await rowsOf(orderId))
      expect(row).toMatchObject({
        status: 'held',
        holdExpiresAt: new Date(Date.parse(NOW) + DEFERRED_RELEASE_MS),
        originalHoldExpiresAt: ORIGINAL,
      })

    freezeDate(after(DEFERRED_RELEASE_MS - 1000))
    const back = await read('test-customer', orderId).expect(200)
    expect(back.body.holdExpiresAt).toBe(ORIGINAL.toISOString())
    for (const row of await rowsOf(orderId))
      expect(row).toMatchObject({ status: 'held', holdExpiresAt: ORIGINAL, originalHoldExpiresAt: null, version: 0 })

    // The delay has no echo: the hold simply lives on, and the sweep leaves it.
    freezeDate(after(10 * MINUTE))
    expect(await sweep(after(10 * MINUTE))).toBe(0)
    await read('test-customer', orderId).expect(200)
  })

  it('no return frees the time after the delay for everyone, and the sweep writes it as a release', async () => {
    const { orderId } = await held('test-customer', squash([1]))
    await leave('test-customer', orderId).expect(204)

    // Until then the time is still taken.
    await hold('test-customer-trusted', squash([1])).expect(409)

    freezeDate(after(DEFERRED_RELEASE_MS))
    const late = await read('test-customer', orderId).expect(409)
    expect(late.body.code).toBe('BOOKING_NOT_HELD')
    const past = await request(app.getHttpServer())
      .get(url(`/${MY_BOOKINGS_PATH}?scope=past`))
      .set(as('test-customer'))
      .expect(200)
    expect(JSON.stringify(past.body)).not.toContain(orderId)

    expect(await sweep(after(DEFERRED_RELEASE_MS))).toBe(1)
    const [row] = await rowsOf(orderId)
    expect(row).toMatchObject({
      status: 'expired',
      originalHoldExpiresAt: null,
      order: { status: 'cancelled' },
      events: [{ kind: 'created' }, { kind: 'hold_released', actorKind: 'system' }],
    })
    expect(await outbox()).toEqual([])
    const swept = await read('test-customer', orderId).expect(409)
    expect(swept.body.code).toBe('BOOKING_NOT_HELD')
  })

  it("after the delay another customer's hold takes the time, and the return is refused", async () => {
    const { orderId } = await held('test-customer', squash([1]))
    await leave('test-customer', orderId).expect(204)
    freezeDate(after(DEFERRED_RELEASE_MS + 1))
    const other = await held('test-customer-trusted', squash([1]))
    expect((await rowsOf(orderId))[0]).toMatchObject({ status: 'expired', originalHoldExpiresAt: null })
    expect(await outbox()).toEqual([])
    await read('test-customer', orderId).expect(409)
    await read('test-customer-trusted', other.orderId).expect(200)
  })

  it("the customer's own court limit sees the time as free after the delay", async () => {
    const first = await held('test-customer', squash([1, 2, 3, 4]))
    await hold('test-customer', squash([5])).expect(409)
    await leave('test-customer', first.orderId).expect(204)
    await hold('test-customer', squash([5])).expect(409)
    freezeDate(after(DEFERRED_RELEASE_MS))
    await hold('test-customer', squash([5])).expect(201)
  })

  it('an explicit release stays immediate, also during the delay, and a late deferred one changes nothing', async () => {
    const direct = await held('test-customer', squash([1]))
    await release('test-customer', direct.orderId).expect(204)
    await hold('test-customer-trusted', squash([1])).expect(201)
    await leave('test-customer', direct.orderId).expect(204)
    expect((await rowsOf(direct.orderId))[0]).toMatchObject({
      status: 'expired',
      originalHoldExpiresAt: null,
      events: [{ kind: 'created' }, { kind: 'hold_released', actorKind: 'customer' }],
    })

    const away = await held('test-customer', squash([2]))
    await leave('test-customer', away.orderId).expect(204)
    await release('test-customer', away.orderId).expect(204)
    expect((await rowsOf(away.orderId))[0]).toMatchObject({
      status: 'expired',
      originalHoldExpiresAt: null,
      events: [{ kind: 'created' }, { kind: 'hold_released', actorKind: 'customer' }],
    })
    await hold('test-customer-trusted', squash([2])).expect(201)
  })

  it("another customer can neither defer nor take back a customer's hold: 404, nothing changes", async () => {
    const { orderId } = await held('test-customer', squash([1]))
    await leave('test-customer-trusted', orderId).expect(404)
    expect((await rowsOf(orderId))[0]).toMatchObject({ holdExpiresAt: ORIGINAL, originalHoldExpiresAt: null })

    await leave('test-customer', orderId).expect(204)
    await read('test-customer-trusted', orderId).expect(404)
    expect((await rowsOf(orderId))[0]).toMatchObject({ originalHoldExpiresAt: ORIGINAL })
  })

  it('is idempotent: repeating it does not push the delay back or lose the original', async () => {
    const { orderId } = await held('test-customer', squash([1]))
    await leave('test-customer', orderId).expect(204)
    freezeDate(after(20_000))
    await leave('test-customer', orderId).expect(204)
    expect((await rowsOf(orderId))[0]).toMatchObject({
      holdExpiresAt: new Date(Date.parse(NOW) + DEFERRED_RELEASE_MS),
      originalHoldExpiresAt: ORIGINAL,
    })
    freezeDate(after(DEFERRED_RELEASE_MS))
    await leave('test-customer', orderId).expect(204)
    expect((await rowsOf(orderId))[0]).toMatchObject({ status: 'held', originalHoldExpiresAt: ORIGINAL })
  })

  it('never lengthens a hold about to run out', async () => {
    const { orderId } = await held('test-customer', squash([1]))
    freezeDate(new Date(ORIGINAL.getTime() - 5000).toISOString())
    await leave('test-customer', orderId).expect(204)
    expect((await rowsOf(orderId))[0]).toMatchObject({ holdExpiresAt: ORIGINAL, originalHoldExpiresAt: ORIGINAL })
    const back = await read('test-customer', orderId).expect(200)
    expect(back.body.holdExpiresAt).toBe(ORIGINAL.toISOString())
  })

  it('a confirmation during the delay works and leaves no mark; a late deferred release answers 409', async () => {
    const { orderId, price } = await held('test-customer', squash([1]))
    await leave('test-customer', orderId).expect(204)
    freezeDate(after(DEFERRED_RELEASE_MS - 1000))
    await confirm('test-customer', orderId, price.fingerprint).expect(200)
    expect((await rowsOf(orderId))[0]).toMatchObject({
      status: 'confirmed_unpaid',
      holdExpiresAt: null,
      originalHoldExpiresAt: null,
    })
    const late = await leave('test-customer', orderId).expect(409)
    expect(late.body.code).toBe('BOOKING_NOT_HELD')
  })

  it('a confirmation after the delay is refused as released', async () => {
    const { orderId, price } = await held('test-customer', squash([1]))
    await leave('test-customer', orderId).expect(204)
    freezeDate(after(DEFERRED_RELEASE_MS))
    const late = await confirm('test-customer', orderId, price.fingerprint).expect(409)
    expect(late.body.code).toBe('BOOKING_NOT_HELD')
  })

  it('a hold that just ran out still mails its customer: the mark is what tells the two apart', async () => {
    const { orderId } = await held('test-customer', squash([1]))
    await sweep(after(16 * MINUTE))
    expect((await rowsOf(orderId))[0]).toMatchObject({
      status: 'expired',
      events: [{ kind: 'created' }, { kind: 'status_changed', actorKind: 'system' }],
    })
    expect((await outbox()).map((row) => row.kind)).toEqual(['booking_expired'])
  })
})
