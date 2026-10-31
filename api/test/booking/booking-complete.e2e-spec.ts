import { INestApplicationContext } from '@nestjs/common'
import { randomBytes, randomUUID } from 'node:crypto'

import { BookingOrigin, BookingStatus, GroupMembershipSource } from '../../generated/prisma'
import { seedDefaultBookingRules } from '../../prisma/seed/booking.seed'
import { CATALOGUE_IDS, seedCatalogue } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS, seedCentres } from '../../prisma/seed/centres.seed'
import { seedIdentities } from '../../prisma/seed/identities.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { PRICING_IDS, seedPricing } from '../../prisma/seed/pricing.seed'
import { CheckInReasonsService } from '../../src/booking/check-in/check-in-reasons.service'
import { BookingCompletionService } from '../../src/booking/completion/booking-completion.service'
import { BookingCompleteTask } from '../../src/booking/cron/booking-complete.task'
import { BookingCronModule } from '../../src/booking/cron/booking-cron.module'
import { CustomLogger } from '../../src/logging/logger.service'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { TenantDb } from '../../src/tenancy/tenant-db.service'
import { createTestTaskContext } from '../create-app'
import { cardBooking, CardBookingInput, deskProfile, JIH } from '../customer-desk/card-fixtures'
import { ownerBooking } from '../utils/booking.utils'
import { inCentre, OwnerTx } from '../utils/centre.utils'
import { court } from '../utils/my-bookings.utils'
import { membership, setCheckInMode } from './check-in-fixtures'

const SEVER = CENTRE_IDS.sever
const SQUASH = CATALOGUE_IDS.activities.squash
/** Tuesday 10 November 2026, 10:00 at jih. */
const NOW = new Date('2026-11-10T09:00:00.000Z')
const MINUTE = 60_000
const HOUR = 60 * MINUTE
/** The courts of the many-rows test: Kurt 4 stays free of them, since `cardBooking` writes there. */
const OTHER_COURTS = [1, 2, 3, 5, 6].map(court)

/** A time on Kurt 4 ending `ago` milliseconds before `NOW`. */
const endedAgo = (ago: number): Pick<CardBookingInput, 'startsAt' | 'minutes'> => ({
  startsAt: new Date(NOW.getTime() - ago - 30 * MINUTE),
  minutes: 30,
})

/**
 * The completion sweep (check-in design §2.4, §5.4; CHK-0) on its own root module, `BookingCronModule`, never
 * `AppModule`: what the current mode closes at its end, the 48 h bound, the keyset walk, the skipped rows, a lost race,
 * and `completeIfDone` for the cards that clear a reason.
 */
describe('BookingCompleteTask', () => {
  let context: INestApplicationContext
  let db: ExtendedPrismaClient
  let task: BookingCompleteTask
  let completion: BookingCompletionService

  const onJih = <T>(fn: (tx: OwnerTx) => Promise<T>): Promise<T> => inCentre(db, JIH, fn)
  /** A booking of a fresh desk profile, so nothing but what the test adds needs the desk. */
  const booked = (ago: number, extra: Partial<CardBookingInput> = {}) =>
    onJih(async (tx) => {
      const profileId = await deskProfile(tx, { firstName: 'Karel', lastName: 'Novotný', phoneE164: null })
      const booking = await cardBooking(tx, {
        profileId,
        status: 'confirmed_unpaid',
        ...endedAgo(ago),
        ...extra,
      })
      return { profileId, ...booking }
    })
  const paid = (ago: number, extra: Partial<CardBookingInput> = {}) =>
    booked(ago, { status: 'confirmed_paid', paid: true, ...extra })
  /** An unpaid booking of a sever customer, so it needs the desk under `when_needed`. */
  const severUnpaid = () =>
    inCentre(db, SEVER, async (tx) => {
      const booking = await ownerBooking(tx, {
        centreId: SEVER,
        profileId: PEOPLE_IDS.severCustomer,
        activityId: CATALOGUE_IDS.activities.severTennis,
        resourceId: CATALOGUE_IDS.resources.severCourt1,
        startsAt: new Date(NOW.getTime() - 2 * HOUR),
        endsAt: new Date(NOW.getTime() - HOUR),
        status: 'confirmed_unpaid',
        currency: 'EUR',
      })
      await tx.orderLine.create({
        data: {
          centreId: SEVER,
          orderId: booking.orderId,
          bookingId: booking.bookingId,
          kind: 'court_time',
          quantity: 1,
          vatRateBp: 2100,
          unitPriceMinor: 2_000,
          amountMinor: 2_000,
        },
      })
      return booking
    })
  const statusOf = (bookingId: string, centreId: string = JIH) =>
    inCentre(db, centreId, async (tx) => {
      const row = await tx.booking.findUniqueOrThrow({ where: { id: bookingId }, select: { status: true } })
      return row.status
    })
  const eventsOf = (bookingId: string, centreId: string = JIH) =>
    inCentre(db, centreId, (tx) =>
      tx.bookingEvent.findMany({
        where: { bookingId, toStatus: 'completed' },
        select: {
          kind: true,
          fromStatus: true,
          toStatus: true,
          actorKind: true,
          actorAccountId: true,
          limitStrike: true,
          details: true,
        },
      }),
    )
  /** In the runtime role with the centre set, as the task runs it, so forced RLS applies. */
  const asTenant = <T>(fn: (tx: Parameters<Parameters<TenantDb['run']>[1]>[0]) => Promise<T>) =>
    context.get(TenantDb).run(JIH, fn)
  const setMode = (mode: 'when_needed' | 'off' | 'everyone') => onJih((tx) => setCheckInMode(tx, mode))

  beforeAll(async () => {
    ;({ context, db } = await createTestTaskContext(BookingCronModule))
    await seedCentres(db)
    await seedIdentities(db)
    await seedCatalogue(db)
    await seedDefaultBookingRules(db)
    await seedPricing(db)
    task = context.get(BookingCompleteTask)
    completion = context.get(BookingCompletionService)
  })

  afterEach(async () => {
    jest.restoreAllMocks()
    await setMode('when_needed')
    for (const centreId of [JIH, SEVER])
      await inCentre(db, centreId, (tx) =>
        tx.booking.updateMany({
          // Imported history never changes (its trigger), so that test keeps a time nothing else uses.
          where: { centreId, status: { notIn: ['cancelled', 'expired'] }, origin: { not: 'imported_history' } },
          data: { status: 'cancelled', holdExpiresAt: null },
        }),
      )
  })

  afterAll(async () => {
    await context.close()
  })

  describe('when_needed', () => {
    it('completes a paid booking with a system event, moving nothing else', async () => {
      const { bookingId, orderId } = await paid(HOUR)
      await task.run(NOW)
      const row = await onJih((tx) =>
        tx.booking.findUniqueOrThrow({
          where: { id: bookingId },
          select: { status: true, version: true, updatedBy: true, order: { select: { status: true } } },
        }),
      )
      expect(row).toEqual({ status: 'completed', version: 1, updatedBy: null, order: { status: 'open' } })
      expect(await eventsOf(bookingId)).toEqual([
        {
          kind: 'status_changed',
          fromStatus: 'confirmed_paid',
          toStatus: 'completed',
          actorKind: 'system',
          actorAccountId: null,
          limitStrike: false,
          details: { reason: 'ended', mode: 'when_needed' },
        },
      ])
      // No outbox row, no settlement hook: completion moves no money (§2.4).
      const after = await onJih(async (tx) => ({
        outbox: await tx.notificationOutbox.count({ where: { centreId: JIH } }),
        lines: await tx.orderLine.count({ where: { orderId } }),
        parts: await tx.orderDuePart.count({ where: { orderId } }),
      }))
      expect(after).toEqual({ outbox: 0, lines: 1, parts: 1 })
    })

    it('completes a booking ending exactly now', async () => {
      const { bookingId } = await paid(0)
      await task.run(NOW)
      expect(await statusOf(bookingId)).toBe('completed')
    })

    it('leaves a booking still running', async () => {
      const { bookingId } = await paid(-MINUTE)
      await task.run(NOW)
      expect(await statusOf(bookingId)).toBe('confirmed_paid')
    })

    it('leaves an unpaid booking open', async () => {
      const { bookingId } = await booked(HOUR)
      await task.run(NOW)
      expect(await statusOf(bookingId)).toBe('confirmed_unpaid')
      expect(await eventsOf(bookingId)).toEqual([])
    })

    it('leaves a paid booking open when its booker has debt elsewhere', async () => {
      const { bookingId, profileId } = await paid(HOUR)
      await onJih((tx) =>
        cardBooking(tx, {
          profileId,
          ...endedAgo(10 * HOUR),
          status: 'cancelled',
          fee: {
            kind: 'cancellation_fee',
            amountMinor: 15_000,
            dueMinor: 15_000,
            at: new Date('2026-11-01T09:00:00Z'),
          },
        }),
      )
      await task.run(NOW)
      expect(await statusOf(bookingId)).toBe('confirmed_paid')
    })

    it('leaves a paid booking open when the document expired, and completes it when it is valid', async () => {
      const expired = await paid(HOUR)
      const valid = await paid(2 * HOUR)
      const studenti = {
        groupId: PRICING_IDS.groups.studenti,
        source: GroupMembershipSource.desk_verified,
        validFrom: '2025-01-01',
      }
      await onJih(async (tx) => {
        await membership(tx, { profileId: expired.profileId, ...studenti, validUntil: '2026-11-09' })
        await membership(tx, { profileId: valid.profileId, ...studenti, validUntil: '2026-12-31' })
      })
      await task.run(NOW)
      expect(await statusOf(expired.bookingId)).toBe('confirmed_paid')
      expect(await statusOf(valid.bookingId)).toBe('completed')
    })
  })

  it('off: completes every candidate, unpaid too, and says so in the event', async () => {
    const unpaid = await booked(HOUR)
    const settled = await paid(2 * HOUR)
    await setMode('off')
    const evaluate = jest.spyOn(context.get(CheckInReasonsService), 'evaluate')
    await task.run(NOW)
    expect(await statusOf(unpaid.bookingId)).toBe('completed')
    expect(await statusOf(settled.bookingId)).toBe('completed')
    expect(await eventsOf(unpaid.bookingId)).toEqual([
      expect.objectContaining({ fromStatus: 'confirmed_unpaid', details: { reason: 'ended', mode: 'off' } }),
    ])
    // Sever and skript evaluate under `when_needed`; jih never does.
    expect(evaluate.mock.calls.flatMap(([, subjects]) => subjects.map((s) => s.bookingId))).toEqual([])
  })

  it('everyone: reads no booking and writes nothing', async () => {
    const { bookingId } = await paid(HOUR)
    await setMode('everyone')
    expect(await asTenant((tx) => completion.completeBatch(tx, NOW, null, 200))).toEqual({
      completed: 0,
      next: null,
      fetched: 0,
    })
    await task.run(NOW)
    expect(await statusOf(bookingId)).toBe('confirmed_paid')
    expect(await eventsOf(bookingId)).toEqual([])
  })

  it('reads the mode of each centre: jih off does not close an unpaid sever booking', async () => {
    const jih = await booked(HOUR)
    const sever = await severUnpaid()
    await setMode('off')
    await task.run(NOW)
    expect(await statusOf(jih.bookingId)).toBe('completed')
    expect(await statusOf(sever.bookingId, SEVER)).toBe('confirmed_unpaid')
  })

  it('sees only 48 hours back: the bound itself is out, a minute inside is in', async () => {
    const atBound = await paid(48 * HOUR)
    const inside = await paid(48 * HOUR - 31 * MINUTE)
    await task.run(NOW)
    expect(await statusOf(atBound.bookingId)).toBe('confirmed_paid')
    expect(await statusOf(inside.bookingId)).toBe('completed')
  })

  it('walks 450 rows of which 300 stay open by the keyset cursor, reading each once, and the loop ends', async () => {
    const rows = await onJih(async (tx) => {
      const profileId = await deskProfile(tx, { firstName: 'Karel', lastName: 'Novotný', phoneE164: null })
      const policy = await tx.cancellationPolicy.findFirstOrThrow({ where: { archivedAt: null } })
      const many = Array.from({ length: 450 }, (_, i) => {
        // Five courts, half-hour slots: 45 hours, all inside the lookback, with equal `endsAt` across the courts.
        const startsAt = NOW.getTime() - 46 * HOUR + Math.floor(i / OTHER_COURTS.length) * 30 * MINUTE
        return {
          orderId: randomUUID(),
          bookingId: randomUUID(),
          resourceId: OTHER_COURTS[i % OTHER_COURTS.length] ?? '',
          startsAt: new Date(startsAt),
          endsAt: new Date(startsAt + 30 * MINUTE),
          // Every third has nothing to pay, so it completes; the other 300 have an unpaid price.
          free: i % 3 === 0,
        }
      })
      await tx.order.createMany({
        data: many.map((r) => ({
          id: r.orderId,
          centreId: JIH,
          customerProfileId: profileId,
          currency: 'CZK' as const,
        })),
      })
      await tx.booking.createMany({
        data: many.map((r) => ({
          id: r.bookingId,
          centreId: JIH,
          resourceId: r.resourceId,
          activityId: SQUASH,
          orderId: r.orderId,
          bookerProfileId: profileId,
          cancellationPolicyId: policy.id,
          status: BookingStatus.confirmed_unpaid,
          source: 'online' as const,
          startsAt: r.startsAt,
          endsAt: r.endsAt,
          qrToken: randomBytes(32).toString('base64url'),
        })),
      })
      await tx.orderLine.createMany({
        data: many
          .filter((r) => !r.free)
          .map((r) => ({
            centreId: JIH,
            orderId: r.orderId,
            bookingId: r.bookingId,
            kind: 'court_time' as const,
            quantity: 1,
            vatRateBp: 2100,
            unitPriceMinor: 10_000,
            amountMinor: 10_000,
          })),
      })
      return many
    })
    const batches = jest.spyOn(completion, 'completeBatch')
    const evaluate = jest.spyOn(context.get(CheckInReasonsService), 'evaluate')
    const evaluatedAtJih = () => {
      const ids = new Set<string>(rows.map((r) => r.bookingId))
      return evaluate.mock.calls.flatMap(([, subjects]) =>
        subjects.map((subject) => subject.bookingId).filter((id) => ids.has(id)),
      )
    }
    const openAtJih = () =>
      onJih((tx) =>
        tx.booking.count({ where: { id: { in: rows.map((r) => r.bookingId) }, status: 'confirmed_unpaid' } }),
      )

    await task.run(NOW)
    const results = await Promise.all(
      batches.mock.results.map((r) => r.value as ReturnType<typeof completion.completeBatch>),
    )
    // Jih's batches come first, by slug; which rows share a batch follows the random ids within one `endsAt`.
    expect(results.slice(0, 3).map(({ fetched }) => fetched)).toEqual([200, 200, 50])
    expect(results.slice(0, 3).reduce((sum, { completed }) => sum + completed, 0)).toBe(150)
    expect(results[2]?.next).toBeNull()
    expect(batches.mock.calls.every(([, now, , limit]) => now === NOW && limit === 200)).toBe(true)
    expect(evaluatedAtJih()).toHaveLength(450)
    expect(new Set(evaluatedAtJih()).size).toBe(450)
    expect(await openAtJih()).toBe(300)

    // The next run reads only those that stayed open, and writes nothing more.
    batches.mockClear()
    evaluate.mockClear()
    await task.run(NOW)
    expect(evaluatedAtJih()).toHaveLength(300)
    expect(await openAtJih()).toBe(300)
    const events = await onJih((tx) =>
      tx.bookingEvent.count({ where: { bookingId: { in: rows.map((r) => r.bookingId) }, toStatus: 'completed' } }),
    )
    expect(events).toBe(150)
  })

  it('a full last batch ends with one more read: an exact multiple of the batch never loops', async () => {
    await paid(HOUR)
    await paid(2 * HOUR)
    const first = await asTenant((tx) => completion.completeBatch(tx, NOW, null, 2))
    expect(first).toEqual({ completed: 2, fetched: 2, next: { endsAt: expect.any(Date), id: expect.any(String) } })
    expect(await asTenant((tx) => completion.completeBatch(tx, NOW, first.next, 2))).toEqual({
      completed: 0,
      next: null,
      fetched: 0,
    })
  })

  it('is idempotent: a second run writes no second event', async () => {
    const { bookingId } = await paid(HOUR)
    await task.run(NOW)
    await task.run(NOW)
    const row = await onJih((tx) =>
      tx.booking.findUniqueOrThrow({ where: { id: bookingId }, select: { version: true } }),
    )
    expect(row.version).toBe(1)
    expect(await eventsOf(bookingId)).toHaveLength(1)
  })

  it('skips a suspended centre', async () => {
    await inCentre(db, SEVER, (tx) =>
      tx.centreSettings.update({ where: { centreId: SEVER }, data: { checkInMode: 'off' } }),
    )
    const { bookingId } = await severUnpaid()
    await db.centre.update({ where: { id: SEVER }, data: { status: 'suspended', suspendedAt: NOW } })
    try {
      await task.run(NOW)
    } finally {
      await db.centre.update({ where: { id: SEVER }, data: { status: 'active', suspendedAt: null } })
      await inCentre(db, SEVER, (tx) =>
        tx.centreSettings.update({ where: { centreId: SEVER }, data: { checkInMode: 'when_needed' } }),
      )
    }
    expect(await statusOf(bookingId, SEVER)).toBe('confirmed_unpaid')
  })

  it('leaves imported history, soft-deleted rows and every status but confirmed alone', async () => {
    await setMode('off')
    const history = await booked(40 * HOUR, { origin: BookingOrigin.imported_history })
    const deleted = await booked(3 * HOUR)
    await onJih((tx) => tx.booking.update({ where: { id: deleted.bookingId }, data: { deletedAt: NOW } }))
    const others = await Promise.all(
      (['checked_in', 'no_show', 'completed', 'cancelled', 'expired'] as const).map(async (status, i) => ({
        status,
        bookingId: (await booked((5 + i) * HOUR, { status })).bookingId,
      })),
    )
    await task.run(NOW)
    expect(await statusOf(history.bookingId)).toBe('confirmed_unpaid')
    // Read raw: the soft-delete extension hides the row from the client.
    const softDeleted = await onJih(
      (tx) =>
        tx.$queryRaw<{ status: string }[]>`SELECT status::text FROM booking WHERE id = ${deleted.bookingId}::uuid`,
    )
    expect(softDeleted).toEqual([{ status: 'confirmed_unpaid' }])
    for (const { status, bookingId } of others) expect(await statusOf(bookingId)).toBe(status)
    expect(
      await asTenant((tx) =>
        completion.completeIfDone(
          tx,
          others.map((o) => o.bookingId),
          NOW,
        ),
      ),
    ).toEqual([])
  })

  describe('a lost race', () => {
    /** Lets another writer in between the read and the write, as a concurrent transaction would commit there. */
    const racing = (write: (tx: Parameters<Parameters<TenantDb['run']>[1]>[0]) => Promise<unknown>) => {
      const reasons = context.get(CheckInReasonsService)
      const evaluate = reasons.evaluate.bind(reasons)
      jest.spyOn(reasons, 'evaluate').mockImplementationOnce(async (tx, subjects, now) => {
        await write(tx)
        return evaluate(tx, subjects, now)
      })
    }

    it('a check-in that got there first wins; the rest of the batch still completes', async () => {
      const raced = await paid(2 * HOUR)
      const other = await paid(HOUR)
      racing((tx) =>
        tx.booking.update({
          where: { id: raced.bookingId },
          data: { status: 'checked_in', version: { increment: 1 } },
        }),
      )
      await task.run(NOW)
      expect(await statusOf(raced.bookingId)).toBe('checked_in')
      expect(await eventsOf(raced.bookingId)).toEqual([])
      expect(await statusOf(other.bookingId)).toBe('completed')
    })

    it('a booking changed under the read (a move) is skipped by its version, and the next run closes it', async () => {
      const raced = await paid(HOUR)
      racing((tx) => tx.booking.update({ where: { id: raced.bookingId }, data: { version: { increment: 1 } } }))
      await task.run(NOW)
      expect(await statusOf(raced.bookingId)).toBe('confirmed_paid')
      expect(await eventsOf(raced.bookingId)).toEqual([])
      await task.run(NOW)
      expect(await statusOf(raced.bookingId)).toBe('completed')
    })
  })

  describe('completeIfDone', () => {
    it('applies the rule at any age, past the 48 hours, and answers the ids completed', async () => {
      const old = await paid(72 * HOUR)
      const unpaid = await booked(73 * HOUR)
      const running = await paid(-HOUR)
      await task.run(NOW)
      expect(await statusOf(old.bookingId)).toBe('confirmed_paid')
      expect(
        await asTenant((tx) =>
          completion.completeIfDone(tx, [old.bookingId, unpaid.bookingId, running.bookingId], NOW),
        ),
      ).toEqual([old.bookingId])
      expect(await statusOf(old.bookingId)).toBe('completed')
      expect(await statusOf(unpaid.bookingId)).toBe('confirmed_unpaid')
      expect(await statusOf(running.bookingId)).toBe('confirmed_paid')
      expect(await eventsOf(old.bookingId)).toEqual([
        expect.objectContaining({ actorKind: 'system', details: { reason: 'ended', mode: 'when_needed' } }),
      ])
      // Done once: a second call finds nothing open.
      expect(await asTenant((tx) => completion.completeIfDone(tx, [old.bookingId], NOW))).toEqual([])
    })

    it('follows the mode: off closes an unpaid one, everyone closes nothing', async () => {
      const unpaid = await booked(72 * HOUR)
      await setMode('everyone')
      expect(await asTenant((tx) => completion.completeIfDone(tx, [unpaid.bookingId], NOW))).toEqual([])
      await setMode('off')
      expect(await asTenant((tx) => completion.completeIfDone(tx, [unpaid.bookingId], NOW))).toEqual([unpaid.bookingId])
    })

    it('never reaches a booking of another centre, and an empty list reads nothing', async () => {
      await setMode('off')
      const sever = await severUnpaid()
      expect(await asTenant((tx) => completion.completeIfDone(tx, [sever.bookingId], NOW))).toEqual([])
      expect(await statusOf(sever.bookingId, SEVER)).toBe('confirmed_unpaid')
      expect(await completion.completeIfDone(undefined as never, [], NOW)).toEqual([])
    })
  })

  it('logs a failing centre, goes on with the others and fails the run at the end', async () => {
    const jih = await paid(HOUR)
    const completeBatch = completion.completeBatch.bind(completion)
    let calls = 0
    jest.spyOn(completion, 'completeBatch').mockImplementation((tx, now, cursor, limit) => {
      calls += 1
      // jih comes first, by slug.
      if (calls === 1) return Promise.reject(new TypeError('boom'))
      return completeBatch(tx, now, cursor, limit)
    })
    const errors = jest.spyOn(context.get(CustomLogger), 'error').mockImplementation(() => undefined)
    await expect(task.run(NOW)).rejects.toThrow('Bookings could not be completed in 1 centre(s).')
    expect(errors.mock.calls).toEqual([
      [
        {
          message: 'Ended bookings of a centre could not be completed',
          code: 'BOOKING_COMPLETE_FAILED',
          centreId: JIH,
          reason: 'TypeError',
        },
      ],
    ])
    expect(calls).toBeGreaterThan(1)
    expect(await statusOf(jih.bookingId)).toBe('confirmed_paid')
  })
})
