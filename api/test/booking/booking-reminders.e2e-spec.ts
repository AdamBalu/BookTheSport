import { INestApplicationContext } from '@nestjs/common'

import { BookingOrigin, BookingStatus } from '../../generated/prisma'
import { seedDefaultBookingRules } from '../../prisma/seed/booking.seed'
import { CATALOGUE_IDS, seedCatalogue } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS, seedCentres } from '../../prisma/seed/centres.seed'
import { seedIdentities } from '../../prisma/seed/identities.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { BookingCronModule } from '../../src/booking/cron/booking-cron.module'
import { BookingRemindersTask } from '../../src/booking/cron/booking-reminders.task'
import { BookingReminders } from '../../src/booking/notifications/booking-reminders'
import { CustomLogger } from '../../src/logging/logger.service'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { createTestTaskContext } from '../create-app'
import { ownerBooking } from '../utils/booking.utils'
import { inCentre } from '../utils/centre.utils'

const JIH = CENTRE_IDS.jih
const SEVER = CENTRE_IDS.sever
const ACT = CATALOGUE_IDS.activities
const court = (n: number) => `ca7a0000-0000-4000-8000-0000000${String(20000 + n)}`
const NOW = new Date('2026-11-10T09:00:00.000Z')
const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const after = (ms: number, from: Date = NOW) => new Date(from.getTime() + ms)
const epoch = (date: Date) => String(Math.floor(date.getTime() / 1000))

interface Fixture {
  startsAt: Date
  resource?: number
  /** Well before any lead unless a test says otherwise. */
  createdAt?: Date
  status?: BookingStatus
  origin?: BookingOrigin
  orderId?: string
  profileId?: string
}

/**
 * The reminder sweep (notifications design §2.6) on its own root module, `BookingCronModule`: one row per order and
 * start, written late inside the lead window, never twice, in each centre's own `TenantDb.run` at its current lead.
 */
describe('BookingRemindersTask', () => {
  let context: INestApplicationContext
  let db: ExtendedPrismaClient
  let task: BookingRemindersTask

  const setLead = (reminderLeadHours: number, centreId: string = JIH) =>
    inCentre(db, centreId, (tx) => tx.centreSettings.update({ where: { centreId }, data: { reminderLeadHours } }))

  const booking = ({
    startsAt,
    resource = 1,
    createdAt = after(-30 * DAY),
    status = BookingStatus.confirmed_unpaid,
    origin = BookingOrigin.native,
    orderId,
    profileId = PEOPLE_IDS.jihCustomer,
  }: Fixture) =>
    inCentre(db, JIH, (tx) =>
      ownerBooking(tx, {
        centreId: JIH,
        profileId,
        activityId: ACT.squash,
        resourceId: court(resource),
        startsAt,
        endsAt: after(HOUR, startsAt),
        status,
        holdExpiresAt: status === BookingStatus.held ? after(HOUR) : null,
        createdAt,
        origin,
        ...(orderId === undefined ? {} : { orderId }),
      }),
    )

  /** What a desk move leaves: the new time and a `moved` event at `at`. */
  const moved = (bookingId: string, to: { startsAt: Date; at: Date }) =>
    inCentre(db, JIH, async (tx) => {
      await tx.booking.update({
        where: { id: bookingId },
        data: { startsAt: to.startsAt, endsAt: after(HOUR, to.startsAt) },
      })
      await tx.bookingEvent.create({
        data: { centreId: JIH, bookingId, kind: 'moved', actorKind: 'staff', createdAt: to.at },
      })
    })

  const outbox = (centreId: string = JIH) =>
    inCentre(db, centreId, (tx) =>
      tx.notificationOutbox.findMany({
        // The PGlite owner is a superuser, which bypasses even FORCE RLS: owner reads filter the centre explicitly.
        where: { centreId },
        select: {
          kind: true,
          dedupeKey: true,
          recipientProfileId: true,
          language: true,
          payload: true,
          status: true,
          sendAfter: true,
        },
        orderBy: { dedupeKey: 'asc' },
      }),
    )
  const keys = async (centreId: string = JIH) => (await outbox(centreId)).map((row) => row.dedupeKey).sort()
  const keyOf = (orderId: string, startsAt: Date) => `booking_reminder:${orderId}:${epoch(startsAt)}`

  beforeAll(async () => {
    ;({ context, db } = await createTestTaskContext(BookingCronModule))
    await seedCentres(db)
    await seedIdentities(db)
    await seedCatalogue(db)
    await seedDefaultBookingRules(db)
    task = context.get(BookingRemindersTask)
  })

  afterEach(async () => {
    jest.restoreAllMocks()
    for (const centreId of [JIH, SEVER]) {
      await setLead(24, centreId)
      await inCentre(db, centreId, async (tx) => {
        // Imported history is immutable: its one fixture stays, on a court no other test uses.
        await tx.booking.updateMany({
          where: { status: { notIn: ['cancelled', 'expired'] }, origin: { not: BookingOrigin.imported_history } },
          data: { status: 'cancelled', holdExpiresAt: null },
        })
        await tx.notificationOutbox.deleteMany()
        await tx.customerProfile.updateMany({ data: { reminderEmails: true } })
      })
    }
  })

  afterAll(async () => {
    await context.close()
  })

  it('writes one row with ids and instants only, in the booker’s language, due at once and pending', async () => {
    const startsAt = after(5 * HOUR)
    const { orderId } = await booking({ startsAt })
    await task.run(NOW)
    expect(await outbox()).toEqual([
      {
        kind: 'booking_reminder',
        dedupeKey: `booking_reminder:${orderId}:${epoch(startsAt)}`,
        recipientProfileId: PEOPLE_IDS.jihCustomer,
        language: 'cs',
        payload: { orderId, startsAt: startsAt.toISOString() },
        status: 'pending',
        sendAfter: NOW,
      },
    ])
  })

  it('window edges: a start at now + lead is due; now and one millisecond past the lead are not', async () => {
    const atLead = await booking({ startsAt: after(24 * HOUR), resource: 1 })
    const nextInstant = await booking({ startsAt: after(1), resource: 2 })
    await booking({ startsAt: after(24 * HOUR + 1), resource: 3 })
    await booking({ startsAt: NOW, resource: 4 })
    await task.run(NOW)
    expect(await keys()).toEqual([keyOf(atLead.orderId, after(24 * HOUR)), keyOf(nextInstant.orderId, after(1))].sort())
  })

  it('lead 0 turns the centre’s reminders off', async () => {
    await booking({ startsAt: after(HOUR) })
    await setLead(0)
    await task.run(NOW)
    expect(await keys()).toEqual([])
  })

  it('skips a booking made after the reminder’s moment; one made exactly then gets its reminder', async () => {
    const startsAt = after(5 * HOUR)
    const remindAt = after(-24 * HOUR, startsAt)
    await booking({ startsAt, resource: 1, createdAt: after(1, remindAt) })
    const atMoment = await booking({ startsAt, resource: 2, createdAt: remindAt })
    await task.run(NOW)
    expect(await keys()).toEqual([keyOf(atMoment.orderId, startsAt)])
  })

  it('skips a booking moved after the reminder’s moment; one moved exactly then gets its reminder', async () => {
    const startsAt = after(5 * HOUR)
    const remindAt = after(-24 * HOUR, startsAt)
    const inside = await booking({ startsAt: after(10 * DAY), resource: 1 })
    await moved(inside.bookingId, { startsAt, at: after(1, remindAt) })
    const atMoment = await booking({ startsAt: after(10 * DAY), resource: 2 })
    await moved(atMoment.bookingId, { startsAt, at: remindAt })
    await task.run(NOW)
    expect(await keys()).toEqual([keyOf(atMoment.orderId, startsAt)])
  })

  it('judges only the latest move: moved long ago, then again inside the lead, is skipped', async () => {
    const startsAt = after(5 * HOUR)
    const { bookingId } = await booking({ startsAt: after(10 * DAY) })
    await moved(bookingId, { startsAt: after(9 * DAY), at: after(-10 * DAY) })
    await moved(bookingId, { startsAt, at: after(-HOUR) })
    await task.run(NOW)
    expect(await keys()).toEqual([])
  })

  it('a booking moved earlier than its window gets its one reminder for the new start', async () => {
    const newStart = after(3 * DAY)
    const { bookingId, orderId } = await booking({ startsAt: after(10 * DAY) })
    await moved(bookingId, { startsAt: newStart, at: NOW })
    await task.run(NOW)
    expect(await keys()).toEqual([])
    const sweep = after(-HOUR, newStart)
    await task.run(sweep)
    await task.run(sweep)
    expect(await keys()).toEqual([keyOf(orderId, newStart)])
  })

  it('a booking moved later after its reminder gets a second one, for the new start', async () => {
    const first = after(5 * HOUR)
    const later = after(5 * DAY)
    const { bookingId, orderId } = await booking({ startsAt: first })
    await task.run(NOW)
    await moved(bookingId, { startsAt: later, at: after(HOUR) })
    await task.run(after(-HOUR, later))
    expect(await keys()).toEqual([keyOf(orderId, first), keyOf(orderId, later)].sort())
  })

  it('skips a customer who opted out, in their own centre only', async () => {
    await inCentre(db, JIH, (tx) =>
      tx.customerProfile.update({ where: { id: PEOPLE_IDS.jihCustomer }, data: { reminderEmails: false } }),
    )
    await booking({ startsAt: after(HOUR) })
    const other = await booking({ startsAt: after(HOUR), resource: 2, profileId: PEOPLE_IDS.jihLimited })
    await task.run(NOW)
    expect(await keys()).toEqual([keyOf(other.orderId, after(HOUR))])
  })

  it('two courts of one order at one start make one row; two starts make two', async () => {
    const start = after(2 * HOUR)
    const later = after(4 * HOUR)
    const { orderId } = await booking({ startsAt: start, resource: 1 })
    await booking({ startsAt: start, resource: 2, orderId })
    await booking({ startsAt: later, resource: 3, orderId })
    await task.run(NOW)
    expect(await keys()).toEqual([keyOf(orderId, start), keyOf(orderId, later)].sort())
  })

  it('one court made late does not cost the order’s other court its reminder', async () => {
    const startsAt = after(2 * HOUR)
    const { orderId } = await booking({ startsAt, resource: 1 })
    await booking({ startsAt, resource: 2, orderId, createdAt: after(-HOUR) })
    await task.run(NOW)
    expect(await keys()).toEqual([keyOf(orderId, startsAt)])
  })

  it('imported bookings get reminders; imported history never', async () => {
    const startsAt = after(HOUR)
    const imported = await booking({ startsAt, resource: 1, origin: BookingOrigin.imported })
    await booking({ startsAt, resource: 6, origin: BookingOrigin.imported_history })
    await task.run(NOW)
    expect(await keys()).toEqual([keyOf(imported.orderId, startsAt)])
  })

  it.each([
    BookingStatus.held,
    BookingStatus.checked_in,
    BookingStatus.cancelled,
    BookingStatus.expired,
    BookingStatus.completed,
    BookingStatus.no_show,
  ])('a %s booking gets no reminder', async (status) => {
    await booking({ startsAt: after(HOUR), status })
    await task.run(NOW)
    expect(await keys()).toEqual([])
  })

  it('a paid booking gets its reminder', async () => {
    const startsAt = after(HOUR)
    const { orderId } = await booking({ startsAt, status: BookingStatus.confirmed_paid })
    await task.run(NOW)
    expect(await keys()).toEqual([keyOf(orderId, startsAt)])
  })

  it('a repeated run writes nothing and leaves a row already sent as it is', async () => {
    const startsAt = after(HOUR)
    const { orderId } = await booking({ startsAt })
    await task.run(NOW)
    await inCentre(db, JIH, (tx) =>
      tx.notificationOutbox.updateMany({ data: { status: 'sent', sentAt: NOW, attempts: 1 } }),
    )
    const written = jest.spyOn(context.get(BookingReminders), 'writeDue')
    await task.run(after(5 * MINUTE))
    await expect(written.mock.results[0]?.value).resolves.toBe(0)
    expect(await outbox()).toEqual([expect.objectContaining({ dedupeKey: keyOf(orderId, startsAt), status: 'sent' })])
  })

  describe('a lead changed between sweeps (Review Focus 5)', () => {
    it('raised from 24 to 48: no second row for that booking and start', async () => {
      const startsAt = after(5 * HOUR)
      const { orderId } = await booking({ startsAt })
      await task.run(NOW)
      await setLead(48)
      await task.run(after(5 * MINUTE))
      expect(await keys()).toEqual([keyOf(orderId, startsAt)])
    })

    it('lowered to 12 after a reminder went out: none either', async () => {
      const startsAt = after(20 * HOUR)
      const { orderId } = await booking({ startsAt })
      await task.run(NOW)
      await inCentre(db, JIH, (tx) =>
        tx.notificationOutbox.updateMany({ data: { status: 'sent', sentAt: NOW, attempts: 1 } }),
      )
      await setLead(12)
      await task.run(after(10 * HOUR))
      expect(await keys()).toEqual([keyOf(orderId, startsAt)])
    })

    it('raised: a booking now inside the longer lead gets its reminder at the current value', async () => {
      const startsAt = after(40 * HOUR)
      const { orderId } = await booking({ startsAt })
      await task.run(NOW)
      expect(await keys()).toEqual([])
      await setLead(48)
      await task.run(NOW)
      expect(await keys()).toEqual([keyOf(orderId, startsAt)])
    })
  })

  describe('centres', () => {
    const severBooking = (startsAt: Date) =>
      inCentre(db, SEVER, (tx) =>
        ownerBooking(tx, {
          centreId: SEVER,
          profileId: PEOPLE_IDS.severCustomer,
          activityId: ACT.severTennis,
          resourceId: court(101),
          startsAt,
          endsAt: after(HOUR, startsAt),
          status: BookingStatus.confirmed_unpaid,
          currency: 'EUR',
          createdAt: after(-30 * DAY),
        }),
      )

    it('sweeps every active centre at its own lead, in its customer’s language', async () => {
      const startsAt = after(30 * HOUR)
      const jih = await booking({ startsAt })
      const sever = await severBooking(startsAt)
      await setLead(48, SEVER)
      await task.run(NOW)
      expect(await keys(JIH)).toEqual([])
      expect(await outbox(SEVER)).toEqual([
        expect.objectContaining({
          dedupeKey: keyOf(sever.orderId, startsAt),
          recipientProfileId: PEOPLE_IDS.severCustomer,
          language: 'en',
        }),
      ])
      await setLead(48)
      await task.run(NOW)
      expect(await keys(JIH)).toEqual([keyOf(jih.orderId, startsAt)])
    })

    it('skips a suspended centre: no row until it is active again', async () => {
      const startsAt = after(HOUR)
      const { orderId } = await severBooking(startsAt)
      await db.centre.update({ where: { id: SEVER }, data: { status: 'suspended', suspendedAt: NOW } })
      try {
        await task.run(NOW)
        expect(await keys(SEVER)).toEqual([])
      } finally {
        await db.centre.update({ where: { id: SEVER }, data: { status: 'active', suspendedAt: null } })
      }
      await task.run(NOW)
      expect(await keys(SEVER)).toEqual([keyOf(orderId, startsAt)])
    })

    it('a centre that fails is logged by id and name only, the others still run, and the run fails at the end', async () => {
      const startsAt = after(HOUR)
      const sever = await severBooking(startsAt)
      await booking({ startsAt })
      const reminders = context.get(BookingReminders)
      const writeDue = reminders.writeDue.bind(reminders)
      jest.spyOn(reminders, 'writeDue').mockImplementation((tx, centre, now) => {
        if (centre.id === JIH) throw new TypeError('A message that quotes jana@example.com.')
        return writeDue(tx, centre, now)
      })
      const logged = jest.spyOn(context.get(CustomLogger), 'error')
      await expect(task.run(NOW)).rejects.toThrow('Reminders could not be written in 1 centre(s).')
      expect(logged).toHaveBeenCalledWith({
        message: 'Reminders of a centre could not be written',
        code: 'BOOKING_REMINDERS_FAILED',
        centreId: JIH,
        reason: 'TypeError',
      })
      expect(await keys(JIH)).toEqual([])
      expect(await keys(SEVER)).toEqual([keyOf(sever.orderId, startsAt)])
    })
  })
})
