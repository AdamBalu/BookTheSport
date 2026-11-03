import { INestApplicationContext } from '@nestjs/common'
import { randomBytes, randomUUID } from 'node:crypto'

import { seedDefaultBookingRules } from '../../prisma/seed/booking.seed'
import { CATALOGUE_IDS, seedCatalogue } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS, seedCentres } from '../../prisma/seed/centres.seed'
import { seedIdentities } from '../../prisma/seed/identities.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { HoldExpiryService } from '../../src/booking/bookings/hold-expiry.service'
import { BookingCronModule } from '../../src/booking/cron/booking-cron.module'
import { BookingHoldsExpireTask } from '../../src/booking/cron/booking-holds-expire.task'
import { addDays } from '../../src/catalogue/availability/local-time'
import { CustomLogger } from '../../src/logging/logger.service'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { createTestTaskContext } from '../create-app'
import { jihAt, ownerBooking } from '../utils/booking.utils'
import { inCentre, OwnerTx } from '../utils/centre.utils'

const JIH = CENTRE_IDS.jih
const SEVER = CENTRE_IDS.sever
const SEVER_PROFILE = 'c2000000-0000-4000-8000-000000000102'
const ACT = CATALOGUE_IDS.activities
const court = (n: number) => `ca7a0000-0000-4000-8000-0000000${String(20000 + n)}`
const NOW = new Date('2026-11-10T09:00:00.000Z')
const D = '2026-11-12'
const MINUTE = 60_000
const STALE = new Date(NOW.getTime() - MINUTE)

/**
 * The hold sweep (design §5.2, ADR draft F) on its own root module, `BookingCronModule`, never `AppModule`: stale holds
 * of every active centre expire with their event, order, e-mail and watch rows; batches of 200; idempotent reruns;
 * suspended centres and live holds untouched; each centre's step sees only its own rows (RLS through `TenantDb.run`).
 */
describe('BookingHoldsExpireTask', () => {
  let context: INestApplicationContext
  let db: ExtendedPrismaClient
  let task: BookingHoldsExpireTask

  const onJih = <T>(fn: (tx: OwnerTx) => Promise<T>): Promise<T> => inCentre(db, JIH, fn)
  const squashHold = (
    resource: number,
    time: string,
    holdExpiresAt: Date,
    profileId: string = PEOPLE_IDS.jihCustomer,
  ) =>
    onJih((tx) =>
      ownerBooking(tx, {
        centreId: JIH,
        profileId,
        activityId: ACT.squash,
        resourceId: court(resource),
        startsAt: jihAt(D, time),
        endsAt: new Date(jihAt(D, time).getTime() + 60 * MINUTE),
        status: 'held',
        holdExpiresAt,
      }),
    )
  /** A stale hold of the sever test customer on its Court 1 (EUR). */
  const severStaleHold = () =>
    inCentre(db, SEVER, (tx) =>
      ownerBooking(tx, {
        centreId: SEVER,
        profileId: SEVER_PROFILE,
        activityId: ACT.severTennis,
        resourceId: court(101),
        startsAt: new Date('2026-11-12T17:00:00.000Z'),
        endsAt: new Date('2026-11-12T18:00:00.000Z'),
        status: 'held',
        holdExpiresAt: STALE,
        currency: 'EUR',
      }),
    )
  const state = (centreId: string, bookingId: string) =>
    inCentre(db, centreId, (tx) =>
      tx.booking.findUniqueOrThrow({
        where: { id: bookingId },
        select: {
          status: true,
          version: true,
          order: { select: { status: true } },
          events: { select: { kind: true, fromStatus: true, toStatus: true, actorKind: true }, orderBy: { id: 'asc' } },
        },
      }),
    )
  const outbox = (centreId: string) =>
    inCentre(db, centreId, (tx) =>
      tx.notificationOutbox.findMany({
        // The PGlite owner is a superuser, which bypasses even FORCE RLS: owner reads filter the centre explicitly.
        where: { centreId },
        select: { kind: true, dedupeKey: true, recipientProfileId: true, language: true, payload: true },
        orderBy: { dedupeKey: 'asc' },
      }),
    )

  beforeAll(async () => {
    ;({ context, db } = await createTestTaskContext(BookingCronModule))
    await seedCentres(db)
    await seedIdentities(db)
    await seedCatalogue(db)
    await seedDefaultBookingRules(db)
    task = context.get(BookingHoldsExpireTask)
  })

  afterEach(async () => {
    jest.restoreAllMocks()
    for (const centreId of [JIH, SEVER])
      await inCentre(db, centreId, async (tx) => {
        await tx.booking.updateMany({
          where: { status: { notIn: ['cancelled', 'expired'] } },
          data: { status: 'cancelled', holdExpiresAt: null },
        })
        await tx.notificationOutbox.deleteMany()
        await tx.bookingWatch.deleteMany()
      })
  })

  afterAll(async () => {
    await context.close()
  })

  it('expires the stale holds of every centre: status, system event, order cancelled, e-mail to the booker', async () => {
    const jih = await squashHold(1, '19:00', STALE)
    const live = await squashHold(2, '19:00', new Date(NOW.getTime() + MINUTE))
    const sever = await severStaleHold()
    await task.run(NOW)
    const expired = {
      status: 'expired',
      version: 1,
      order: { status: 'cancelled' },
      events: [
        { kind: 'created', fromStatus: null, toStatus: 'held', actorKind: 'system' },
        { kind: 'status_changed', fromStatus: 'held', toStatus: 'expired', actorKind: 'system' },
      ],
    }
    expect(await state(JIH, jih.bookingId)).toEqual(expired)
    expect(await state(SEVER, sever.bookingId)).toEqual(expired)
    expect(await state(JIH, live.bookingId)).toMatchObject({ status: 'held', version: 0, order: { status: 'open' } })
    expect(await outbox(JIH)).toEqual([
      {
        kind: 'booking_expired',
        dedupeKey: `booking_expired:${jih.orderId}`,
        recipientProfileId: PEOPLE_IDS.jihCustomer,
        language: 'cs',
        payload: { orderId: jih.orderId },
      },
    ])
    expect(await outbox(SEVER)).toEqual([
      {
        kind: 'booking_expired',
        dedupeKey: `booking_expired:${sever.orderId}`,
        recipientProfileId: SEVER_PROFILE,
        language: 'en',
        payload: { orderId: sever.orderId },
      },
    ])
    // Idempotent: a second run (and a run at the same instant) writes nothing more.
    await task.run(NOW)
    expect((await state(JIH, jih.bookingId)).events).toHaveLength(2)
    expect(await outbox(JIH)).toHaveLength(1)
  })

  it("tells other profiles' watches on the freed day whose part overlaps, for every activity its court serves", async () => {
    const hold = await squashHold(3, '18:00', STALE)
    const watch = (
      customerProfileId: string,
      activityId: string,
      part: 'all_day' | 'afternoon' | 'evening',
      date = D,
    ) => ({
      id: randomUUID(),
      centreId: JIH,
      customerProfileId,
      activityId,
      date: new Date(`${date}T00:00:00.000Z`),
      part,
    })
    const watches = [
      watch(PEOPLE_IDS.jihWatch, ACT.squash, 'evening'), // 17:00–24:00 overlaps 18:00–19:00
      watch(PEOPLE_IDS.jihTrusted, ACT.squash, 'all_day'),
      watch(PEOPLE_IDS.jihLimited, ACT.squash, 'afternoon'), // 12:00–17:00: no overlap
      watch(PEOPLE_IDS.jihDebt, ACT.badminton, 'evening'), // Kurt 3 of Squash does not serve Badminton
      watch(PEOPLE_IDS.jihDebt, ACT.squash, 'evening', addDays(D, 1)), // another day
      watch(PEOPLE_IDS.jihCustomer, ACT.squash, 'evening'), // the booker's own watch
    ]
    await onJih(async (tx) => {
      await tx.bookingWatch.createMany({ data: watches })
      await tx.bookingWatch.create({ data: { ...watch(PEOPLE_IDS.jihDebt, ACT.squash, 'evening'), deletedAt: NOW } })
    })
    await task.run(NOW)
    const rows = (await outbox(JIH)).filter((row) => row.kind === 'watch_slot_free')
    const [evening, allDay] = watches
    expect(rows).toEqual(
      [evening, allDay]
        .map((w) => ({
          kind: 'watch_slot_free',
          dedupeKey: `watch_slot_free:${w?.id ?? ''}:order:${hold.orderId}`,
          recipientProfileId: w?.customerProfileId,
          language: 'cs',
          payload: { watchId: w?.id, orderId: hold.orderId },
        }))
        .sort((a, b) => a.dedupeKey.localeCompare(b.dedupeKey)),
    )
    const notified = await onJih((tx) =>
      tx.bookingWatch.findMany({ where: { notifiedAt: { not: null } }, select: { id: true } }),
    )
    expect(notified.map((w) => w.id).sort()).toEqual([evening?.id, allDay?.id].sort())
  })

  it('expires an order split across batches court by court: cancelled once with the last, one e-mail, one watch row', async () => {
    const first = await squashHold(1, '18:00', STALE)
    const second = await onJih((tx) =>
      ownerBooking(tx, {
        centreId: JIH,
        profileId: PEOPLE_IDS.jihCustomer,
        activityId: ACT.squash,
        resourceId: court(2),
        startsAt: jihAt(D, '18:00'),
        endsAt: jihAt(D, '19:00'),
        status: 'held',
        holdExpiresAt: STALE,
        orderId: first.orderId,
      }),
    )
    const watchId = randomUUID()
    await onJih((tx) =>
      tx.bookingWatch.create({
        data: {
          id: watchId,
          centreId: JIH,
          customerProfileId: PEOPLE_IDS.jihWatch,
          activityId: ACT.squash,
          date: new Date(`${D}T00:00:00.000Z`),
          part: 'evening',
        },
      }),
    )
    const holds = context.get(HoldExpiryService)
    const batch = () => inCentre(db, JIH, (tx) => holds.expireBatch(tx, { id: JIH, timezone: 'Europe/Prague' }, NOW, 1))
    expect(await batch()).toBe(1)
    const orderStatus = async () => (await state(JIH, first.bookingId)).order.status
    // One court ended, the other is still held: the order stays open (design §18.4).
    expect(await orderStatus()).toBe('open')
    expect(await batch()).toBe(1)
    expect(await orderStatus()).toBe('cancelled')
    expect((await state(JIH, second.bookingId)).status).toBe('expired')
    expect(await batch()).toBe(0)
    expect(await outbox(JIH)).toEqual([
      {
        kind: 'booking_expired',
        dedupeKey: `booking_expired:${first.orderId}`,
        recipientProfileId: PEOPLE_IDS.jihCustomer,
        language: 'cs',
        payload: { orderId: first.orderId },
      },
      {
        kind: 'watch_slot_free',
        dedupeKey: `watch_slot_free:${watchId}:order:${first.orderId}`,
        recipientProfileId: PEOPLE_IDS.jihWatch,
        language: 'cs',
        payload: { watchId, orderId: first.orderId },
      },
    ])
  })

  it('tells nobody about a hold for a time that has already begun (review L1)', async () => {
    const begun = await onJih((tx) =>
      ownerBooking(tx, {
        centreId: JIH,
        profileId: PEOPLE_IDS.jihCustomer,
        activityId: ACT.squash,
        resourceId: court(4),
        startsAt: new Date(NOW.getTime() - 30 * MINUTE),
        endsAt: new Date(NOW.getTime() + 30 * MINUTE),
        status: 'held',
        holdExpiresAt: STALE,
      }),
    )
    await onJih((tx) =>
      tx.bookingWatch.create({
        data: {
          centreId: JIH,
          customerProfileId: PEOPLE_IDS.jihWatch,
          activityId: ACT.squash,
          date: new Date('2026-11-10T00:00:00.000Z'),
          part: 'all_day',
        },
      }),
    )
    await task.run(NOW)
    expect((await state(JIH, begun.bookingId)).status).toBe('expired')
    expect(await outbox(JIH)).toEqual([])
  })

  it('logs a failing centre, goes on with the others and fails the run at the end', async () => {
    const jih = await squashHold(5, '19:00', STALE)
    const holds = context.get(HoldExpiryService)
    const expireBatch = holds.expireBatch.bind(holds)
    const spy = jest.spyOn(holds, 'expireBatch').mockImplementation((tx, centre, now, limit) => {
      if (centre.id === CENTRE_IDS.jih) return Promise.reject(new TypeError('boom'))
      return expireBatch(tx, centre, now, limit)
    })
    const errors = jest.spyOn(context.get(CustomLogger), 'error').mockImplementation(() => undefined)
    await expect(task.run(NOW)).rejects.toThrow('Stale holds could not be expired in 1 centre(s).')
    expect(errors.mock.calls).toEqual([
      [
        {
          message: 'Stale holds of a centre could not be expired',
          code: 'BOOKING_HOLDS_EXPIRE_FAILED',
          centreId: CENTRE_IDS.jih,
          reason: 'TypeError',
        },
      ],
    ])
    // The other centres ran (skript after jih, by slug), and jih's hold waits for the next run.
    expect(spy).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ id: CENTRE_IDS.skript }), NOW, 200)
    expect((await state(JIH, jih.bookingId)).status).toBe('held')
  })

  it('works in batches of 200 until a batch is short, and skips suspended centres', async () => {
    const many = await onJih(async (tx) => {
      const policy = await tx.cancellationPolicy.findFirstOrThrow({ where: { archivedAt: null } })
      const rows = Array.from({ length: 201 }, (_, i) => {
        const day = addDays(D, Math.floor(i / 180))
        const slot = i % 180
        const startsAt = jihAt(day, '07:00').getTime() + (slot % 30) * 30 * MINUTE
        return {
          orderId: randomUUID(),
          bookingId: randomUUID(),
          resourceId: court(1 + Math.floor(slot / 30)),
          startsAt: new Date(startsAt),
          endsAt: new Date(startsAt + 30 * MINUTE),
        }
      })
      await tx.order.createMany({
        data: rows.map((r) => ({
          id: r.orderId,
          centreId: JIH,
          customerProfileId: PEOPLE_IDS.jihCustomer,
          currency: 'CZK',
        })),
      })
      await tx.booking.createMany({
        data: rows.map((r) => ({
          id: r.bookingId,
          centreId: JIH,
          resourceId: r.resourceId,
          activityId: ACT.squash,
          orderId: r.orderId,
          bookerProfileId: PEOPLE_IDS.jihCustomer,
          cancellationPolicyId: policy.id,
          status: 'held' as const,
          source: 'online' as const,
          startsAt: r.startsAt,
          endsAt: r.endsAt,
          holdExpiresAt: STALE,
          qrToken: randomBytes(32).toString('base64url'),
        })),
      })
      return rows.length
    })
    const suspended = await severStaleHold()
    await db.centre.update({ where: { id: SEVER }, data: { status: 'suspended', suspendedAt: NOW } })
    const batches = jest.spyOn(context.get(HoldExpiryService), 'expireBatch')
    try {
      await task.run(NOW)
    } finally {
      await db.centre.update({ where: { id: SEVER }, data: { status: 'active', suspendedAt: null } })
    }
    expect(batches.mock.calls.map(([, centre, , limit]) => [centre, limit])).toEqual([
      [{ id: JIH, timezone: 'Europe/Prague' }, 200],
      [{ id: JIH, timezone: 'Europe/Prague' }, 200],
      [{ id: CENTRE_IDS.skript, timezone: 'Europe/Prague' }, 200],
      // Stěna has no reservations; the sweep still walks every active centre.
      [{ id: CENTRE_IDS.stena, timezone: 'Europe/Prague' }, 200],
      [{ id: CENTRE_IDS.vychod, timezone: 'Europe/Prague' }, 200],
    ])
    expect(await Promise.all(batches.mock.results.map((r) => r.value as Promise<number>))).toEqual([200, 1, 0, 0, 0])
    const left = await onJih((tx) => tx.booking.count({ where: { centreId: JIH, status: 'held' } }))
    expect({ expired: many, left }).toEqual({ expired: 201, left: 0 })
    expect(await outbox(JIH)).toHaveLength(201)
    expect((await state(SEVER, suspended.bookingId)).status).toBe('held')
  })
})
