import { Controller, Get, INestApplication, Inject, Module } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'
import request from 'supertest'

import { BookingStatus } from '../../generated/prisma'
import { CATALOGUE_IDS } from '../../prisma/seed/catalogue.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { Public } from '../../src/auth/authentication/public.decorator'
import {
  CLOSURE_IMPACT,
  ClosureImpact,
  ClosureWindow,
  SavedClosure,
} from '../../src/catalogue/closures/closure-impact.port'
import { IMPACT_PATH, RESOURCE_CLOSURES_TAG } from '../../src/catalogue/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { Needs } from '../../src/tenancy/needs.decorator'
import { createTestApp } from '../create-app'
import { getAuthHeader } from '../utils/auth.utils'
import { jihAt, ownerBooking } from '../utils/booking.utils'
import { centreUrl, inCentre, OwnerTx, seedTestCentres } from '../utils/centre.utils'
import { freezeDate } from '../utils/clock.utils'
import { bookingSpecApp, court, freeTheCourts, JIH } from '../utils/my-bookings.utils'

const PROBE_PATH = '/closure-impact-probe'
const WINDOW: ClosureWindow = {
  resourceId: '00000000-0000-4000-8000-0000000000aa',
  startsAt: new Date('2030-01-01T10:00:00.000Z'),
  endsAt: new Date('2030-01-01T12:00:00.000Z'),
}
const SAVED: SavedClosure = { ...WINDOW, closureId: 'closure-1', reasonKind: 'repair', reason: 'Oprava' }

/** Spec-local: calls the port the way the closure service will, inside the request's tenant transaction. */
@Public()
@Needs.core()
@Controller(PROBE_PATH.slice(1))
class ClosureImpactProbeController {
  constructor(
    @Inject(CLOSURE_IMPACT) private readonly impact: ClosureImpact,
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
  ) {}

  @Get()
  async probe() {
    const tx = this.txHost.tx
    const counted = await this.impact.countAffected(tx, WINDOW)
    const saved = await this.impact.closureSaved(tx, SAVED, null)
    await this.impact.closureRemoved(tx, 'closure-1')
    return { counted, saved }
  }
}

@Module({ controllers: [ClosureImpactProbeController] })
class ClosureImpactProbeModule {}

/** Resources-opening-hours design §6 (ADR-0038 draft): the RES-7 port, its default binding and the test override. */
describe('CLOSURE_IMPACT port', () => {
  const probe = (app: INestApplication) => request(app.getHttpServer()).get(centreUrl('jih', PROBE_PATH)).expect(200)

  it('is bound to the booking implementation: a window without bookings affects nothing, writes nothing', async () => {
    const app = await createTestApp({ imports: [ClosureImpactProbeModule] })
    try {
      await seedTestCentres(app)
      expect((await probe(app)).body).toEqual({ counted: 0, saved: 0 })
    } finally {
      await app.close()
    }
  })

  it('is replaced by createTestApp providers, and the fake runs in the request transaction', async () => {
    const calls: unknown[] = []
    const fake: ClosureImpact = {
      async countAffected(tx, window) {
        const [session] = await tx.$queryRaw<{ role: string }[]>`SELECT current_user::text AS role`
        calls.push({ countAffected: window, role: session?.role })
        return 7
      },
      countAffectedMany(_tx, windows) {
        calls.push({ countAffectedMany: windows })
        return Promise.resolve(windows.map(() => 7))
      },
      closureSaved(_tx, closure, previous) {
        calls.push({ closureSaved: closure, previous })
        return Promise.resolve(2)
      },
      closureRemoved(_tx, closureId) {
        calls.push({ closureRemoved: closureId })
        return Promise.resolve()
      },
    }
    const app = await createTestApp({
      imports: [ClosureImpactProbeModule],
      providers: [{ provide: CLOSURE_IMPACT, useValue: fake }],
    })
    try {
      await seedTestCentres(app)
      expect((await probe(app)).body).toEqual({ counted: 7, saved: 2 })
      expect(calls).toEqual([
        { countAffected: WINDOW, role: 'bts_app' },
        { closureSaved: SAVED, previous: null },
        { closureRemoved: 'closure-1' },
      ])
    } finally {
      await app.close()
    }
  })
})

/** Customer-booking design §5.4 (T5): `BookingClosureImpact`, the real binding, through the closure routes. */
describe('BookingClosureImpact', () => {
  /** Tuesday 10 November 2026, 10:00 at jih (CET). */
  const NOW = '2026-11-10T09:00:00.000Z'
  const D = '2026-11-12'
  const CLOSURES = `/${RESOURCE_CLOSURES_TAG}`
  let app: INestApplication
  let db: ExtendedPrismaClient
  let ids: Record<'confirmed' | 'liveHold' | 'staleHold' | 'otherCourt', string>

  const onJih = <T>(fn: (tx: OwnerTx) => Promise<T>): Promise<T> => inCentre(db, JIH, fn)
  const api = () => request(app.getHttpServer())
  const admin = () => getAuthHeader('test-centre-admin')
  /** A closure window of Kurt `n` on D from `from` to `to` (local minutes). */
  const window = (n: number, from: number, to: number) => ({
    resourceId: court(n),
    startsOn: D,
    startsAtMinute: from,
    endsOn: D,
    endsAtMinute: to,
  })
  const closure = (n: number, from: number, to: number) => ({
    ...window(n, from, to),
    reasonKind: 'repair',
    reason: 'Oprava',
  })
  const closureRows = () =>
    onJih((tx) =>
      tx.notificationOutbox.findMany({
        where: { centreId: JIH, kind: 'resource_closure' },
        select: { dedupeKey: true, recipientProfileId: true, language: true, payload: true },
        orderBy: { createdAt: 'asc' },
      }),
    )

  beforeAll(async () => {
    ;({ app, db } = await bookingSpecApp())
    const now = new Date(NOW).getTime()
    const booking = (
      tx: OwnerTx,
      n: number,
      time: string,
      status: BookingStatus,
      holdExpiresAt: Date | null = null,
    ) => {
      const startsAt = jihAt(D, time)
      return ownerBooking(tx, {
        centreId: JIH,
        profileId: PEOPLE_IDS.jihCustomer,
        activityId: CATALOGUE_IDS.activities.squash,
        resourceId: court(n),
        startsAt,
        endsAt: new Date(startsAt.getTime() + 3_600_000),
        status,
        holdExpiresAt,
      })
    }
    ids = await onJih(async (tx) => {
      const confirmed = await booking(tx, 2, '10:00', 'confirmed_unpaid')
      // Not affected: cancelled, expired, completed, no-show (the port's contract) and a stale hold (expired already).
      for (const status of ['cancelled', 'expired'] as const) await booking(tx, 2, '10:00', status)
      // Over: they block their time like the constraint says, yet a closure no longer concerns them.
      await booking(tx, 2, '09:00', 'completed')
      await booking(tx, 2, '15:00', 'no_show')
      const liveHold = await booking(tx, 2, '12:00', 'held', new Date(now + 600_000))
      const staleHold = await booking(tx, 2, '14:00', 'held', new Date(now - 60_000))
      const otherCourt = await booking(tx, 3, '10:00', 'confirmed_paid')
      return {
        confirmed: confirmed.bookingId,
        liveHold: liveHold.bookingId,
        staleHold: staleHold.bookingId,
        otherCourt: otherCourt.bookingId,
      }
    })
  })

  beforeEach(() => {
    freezeDate(NOW)
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  afterAll(async () => {
    await onJih(freeTheCourts)
    await app.close()
  })

  it('counts the active bookings under a window: a live hold counts; stale, cancelled and over do not', async () => {
    const impact = (w: ReturnType<typeof window>) =>
      api()
        .get(centreUrl('jih', `${CLOSURES}/${IMPACT_PATH}`))
        .query(w)
        .set(admin())
        .expect(200)
    expect((await impact(window(2, 540, 960))).body).toEqual({ affectedBookingCount: 2 })
    expect((await impact(window(2, 660, 720))).body).toEqual({ affectedBookingCount: 0 })
    expect((await impact(window(3, 0, 1440))).body).toEqual({ affectedBookingCount: 1 })
  })

  it('counts many windows in one query, in their order', async () => {
    const impact = app.get<ClosureImpact>(CLOSURE_IMPACT)
    const counts = await onJih((tx) =>
      impact.countAffectedMany(tx as never, [
        { resourceId: court(3), startsAt: jihAt(D, '00:00'), endsAt: jihAt(D, '23:00') },
        { resourceId: court(2), startsAt: jihAt(D, '09:00'), endsAt: jihAt(D, '16:00') },
        { resourceId: court(2), startsAt: jihAt(D, '10:59'), endsAt: jihAt(D, '11:00') },
        { resourceId: court(5), startsAt: jihAt(D, '09:00'), endsAt: jihAt(D, '16:00') },
      ]),
    )
    expect(counts).toEqual([1, 2, 1, 0])
  })

  it('e-mails only the newly affected bookers when a closure is saved and widened, and changes no booking', async () => {
    const created = await api()
      .post(centreUrl('jih', CLOSURES))
      .set(admin())
      .send(closure(2, 540, 690))
      .expect(201)
    const closureId = created.body.id as string
    expect(created.body.affectedBookingCount).toBe(1)
    const row = (bookingId: string) => ({
      dedupeKey: `resource_closure:${closureId}:${bookingId}`,
      recipientProfileId: PEOPLE_IDS.jihCustomer,
      language: 'cs',
      payload: { closureId, bookingId },
    })
    expect(await closureRows()).toEqual([row(ids.confirmed)])
    const widened = await api()
      .patch(centreUrl('jih', `${CLOSURES}/${closureId}`))
      .set(admin())
      .send(closure(2, 540, 960))
      .expect(200)
    expect(widened.body.affectedBookingCount).toBe(2)
    expect(await closureRows()).toEqual([row(ids.confirmed), row(ids.liveHold)])
    const list = await api()
      .get(centreUrl('jih', `${CLOSURES}?resourceId=${court(2)}`))
      .set(admin())
      .expect(200)
    expect(list.body.data).toEqual([expect.objectContaining({ id: closureId, affectedBookingCount: 2 })])
    await api()
      .delete(centreUrl('jih', `${CLOSURES}/${closureId}`))
      .set(admin())
      .expect(204)
    expect(await closureRows()).toHaveLength(2)
    const statuses = await onJih((tx) =>
      tx.booking.findMany({ where: { id: { in: Object.values(ids) } }, select: { id: true, status: true } }),
    )
    expect(Object.fromEntries(statuses.map((b) => [b.id, b.status]))).toEqual({
      [ids.confirmed]: 'confirmed_unpaid',
      [ids.liveHold]: 'held',
      [ids.staleHold]: 'held',
      [ids.otherCourt]: 'confirmed_paid',
    })
  })
})
