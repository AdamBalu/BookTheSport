import { INestApplicationContext } from '@nestjs/common'
import { randomUUID } from 'node:crypto'
import { toBuffer } from 'qrcode'

import {
  BookingStatus,
  GroupJoinRule,
  GroupMembershipSource,
  GroupValidityKind,
  Language,
  NotificationKind,
  OutboxStatus,
} from '../../generated/prisma'
import { seedDefaultBookingRules } from '../../prisma/seed/booking.seed'
import { CATALOGUE_IDS, seedCatalogue } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS, seedCentres } from '../../prisma/seed/centres.seed'
import { seedIdentities } from '../../prisma/seed/identities.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { mailSpan, mailStart } from '../../src/booking/notifications/booking-mail-format'
import {
  BookingMailKind,
  isStillTrue,
  MailFacts,
  watchMailDueAt,
} from '../../src/booking/notifications/booking-mail-rules'
import { addDays, fromLocalDate } from '../../src/catalogue/availability/local-time'
import { NotificationsCronModule } from '../../src/notifications/cron/notifications-cron.module'
import { NotificationsSendTask } from '../../src/notifications/cron/notifications-send.task'
import { MAIL_SENDER, MailMessage } from '../../src/notifications/mail/mail-sender.port'
import { QR_PNG_OPTIONS } from '../../src/notifications/mail/render-mail'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { createTestTaskContext } from '../create-app'
import { jihAt, ownerBooking, PRAGUE } from '../utils/booking.utils'
import { inCentre, TEST_BASE_DOMAIN } from '../utils/centre.utils'
import { FakeMailSender } from '../utils/fake-mail-sender'

const JIH = CENTRE_IDS.jih
const SEVER = CENTRE_IDS.sever
const SKRIPT = CENTRE_IDS.skript
const ACT = CATALOGUE_IDS.activities
const court = (n: number) => `ca7a0000-0000-4000-8000-0000000${String(20000 + n)}`
const JANA = PEOPLE_IDS.jihCustomer
const WATCHER = PEOPLE_IDS.jihWatch
const SEVER_CUSTOMER = PEOPLE_IDS.severCustomer
const SEVER_COURT = CATALOGUE_IDS.resources.severCourt1
const NOW = new Date('2026-11-10T09:00:00.000Z')
const MINUTE = 60_000
const HOUR = 60 * MINUTE
const after = (ms: number, from: Date = NOW) => new Date(from.getTime() + ms)
const GROUP = 'd0000000-0000-4000-8000-000000000011'
const JIH_ORIGIN = `http://jih.${TEST_BASE_DOMAIN}`

/** Every test takes its own day, so no two fixtures fight over a court. */
let nextDay = 11
const freshDay = () => {
  nextDay += 1
  return addDays('2027-01-01', nextDay)
}

const nbsp = (text: string) => text.replace(/ /g, ' ')

/**
 * The seven booking kinds and student status through the real worker, the real sources and the real renderer, with the
 * fake sender (design §2.2, §2.3, §2.7, plan P1). Asserted against the frames G-N3–G-N5: subject, heading, every line.
 */
describe('Booking e-mails', () => {
  let context: INestApplicationContext
  let db: ExtendedPrismaClient
  let task: NotificationsSendTask
  const sender = new FakeMailSender()

  interface CourtFixture {
    date?: string
    time?: string
    minutes?: number
    resource?: number
    status?: BookingStatus
    orderId?: string
    profileId?: string
    activityId?: string
    holdExpiresAt?: Date | null
    priceMinor?: number
  }

  const booking = async ({
    date = freshDay(),
    time = '18:00',
    minutes = 60,
    resource = 2,
    status = BookingStatus.confirmed_unpaid,
    orderId,
    profileId = JANA,
    activityId = ACT.squash,
    holdExpiresAt = null,
    priceMinor,
  }: CourtFixture = {}) => {
    const startsAt = jihAt(date, time)
    const endsAt = after(minutes * MINUTE, startsAt)
    const ids = await inCentre(db, JIH, async (tx) => {
      const created = await ownerBooking(tx, {
        centreId: JIH,
        profileId,
        activityId,
        resourceId: court(resource),
        startsAt,
        endsAt,
        status,
        holdExpiresAt,
        createdAt: after(-HOUR),
        ...(orderId === undefined ? {} : { orderId }),
      })
      if (priceMinor !== undefined)
        await tx.orderLine.create({
          data: {
            centreId: JIH,
            orderId: created.orderId,
            bookingId: created.bookingId,
            kind: 'court_time',
            quantity: 1,
            unitPriceMinor: priceMinor,
            amountMinor: priceMinor,
            vatRateBp: 0,
          },
        })
      return created
    })
    return { ...ids, startsAt, endsAt, date }
  }

  const queue = (
    kind: NotificationKind,
    language: Language,
    payload: Readonly<Record<string, string | number>>,
    {
      centreId = JIH,
      profileId = JANA,
      dedupeKey = `${kind}:${randomUUID()}`,
    }: { centreId?: string; profileId?: string; dedupeKey?: string } = {},
  ) =>
    inCentre(db, centreId, async (tx) => {
      const { id } = await tx.notificationOutbox.create({
        data: {
          centreId,
          recipientProfileId: profileId,
          kind,
          language,
          dedupeKey,
          payload,
          sendAfter: after(-MINUTE),
          createdAt: after(-MINUTE),
        },
        select: { id: true },
      })
      return id
    })

  const stateOf = (id: string, centreId: string = JIH) =>
    inCentre(db, centreId, (tx) =>
      tx.notificationOutbox.findUniqueOrThrow({ where: { id }, select: { status: true, outcome: true } }),
    )

  /** Runs the worker on the row: the message it sent, or fails the test with the row's state. */
  const sentOf = async (id: string, now: Date = NOW, centreId: string = JIH): Promise<MailMessage> => {
    sender.reset()
    await task.run(now)
    expect(await stateOf(id, centreId)).toEqual({ status: OutboxStatus.sent, outcome: null })
    const [message] = sender.sent
    if (!message) throw new Error('Nothing was sent.')
    return message
  }

  const expectStale = async (id: string, now: Date = NOW) => {
    sender.reset()
    await task.run(now)
    expect(await stateOf(id)).toEqual({ status: OutboxStatus.skipped, outcome: 'stale' })
    expect(sender.attempts).toEqual([])
  }

  const qrOf = (token: string) => toBuffer(token, QR_PNG_OPTIONS)
  const tokenOf = (id: string) =>
    inCentre(db, JIH, async (tx) => {
      const { qrToken } = await tx.booking.findUniqueOrThrow({ where: { id }, select: { qrToken: true } })
      return qrToken
    })

  const FOOTER = 'Sportcentrum Jih\nJižní 1234/5, 639 00 Brno\n+420 500 100 200 · recepce@sportcentrum-jih.cz'

  beforeAll(async () => {
    ;({ context, db } = await createTestTaskContext(NotificationsCronModule, undefined, [
      { provide: MAIL_SENDER, useValue: sender },
    ]))
    await seedCentres(db)
    await seedIdentities(db)
    await seedCatalogue(db)
    await seedDefaultBookingRules(db)
    await inCentre(db, JIH, (tx) =>
      tx.centreSite.update({
        where: { centreId: JIH },
        data: {
          addressStreet: 'Jižní 1234/5',
          addressPostalCode: '639 00',
          addressCity: 'Brno',
          contactPhoneE164: '+420500100200',
          contactEmail: 'recepce@sportcentrum-jih.cz',
        },
      }),
    )
    await inCentre(db, JIH, (tx) =>
      tx.customerGroup.create({
        data: {
          id: GROUP,
          centreId: JIH,
          name: 'Studenti',
          sortOrder: 1,
          joinRule: GroupJoinRule.desk_verified,
          validityKind: GroupValidityKind.document,
        },
      }),
    )
    task = context.get(NotificationsSendTask)
  })

  afterAll(async () => {
    await context.close()
  })

  describe('booking_confirmed', () => {
    it('cs, one court: the frame G-N3, with its QR and `booking.ics`', async () => {
      const { bookingId, orderId } = await booking({ date: '2026-11-12', resource: 2, priceMinor: 32000 })
      const id = await queue('booking_confirmed', 'cs', { orderId })

      const message = await sentOf(id)

      expect(message.subject).toBe('Rezervace potvrzena: Squash, čt 12. 11. 2026, 18:00')
      expect(message.from.name).toBe('Sportcentrum Jih')
      expect(message.replyTo).toBe('recepce@sportcentrum-jih.cz')
      expect(message.text).toBe(
        [
          'Rezervace je potvrzená',
          'Dobrý den,',
          'Squash · Kurt 2\nčt 12. 11. 2026, 18:00–19:00',
          `Cena ${nbsp('320 Kč')} · zaplatíte na recepci`,
          `Moje rezervace: ${JIH_ORIGIN}/bookings/${bookingId}`,
          FOOTER,
        ].join('\n\n'),
      )
      expect(message.html).toContain('Kód rezervace')
      expect(message.html).toContain('alt="QR kód rezervace"')
      expect(message.html).toContain(`href="${JIH_ORIGIN}/bookings/${bookingId}"`)
      expect(message.inlineImages).toHaveLength(1)
      expect(message.inlineImages[0]?.content.equals(await qrOf(await tokenOf(bookingId)))).toBe(true)
      expect(message.attachments.map(({ filename, contentType }) => ({ filename, contentType }))).toEqual([
        { filename: 'booking.ics', contentType: 'text/calendar; charset=utf-8' },
      ])
      expect(message.attachments[0]?.content).toContain(`UID:${bookingId}@jih`)
      expect(message.attachments[0]?.content).toContain('SEQUENCE:0\r\n')
    })

    it('en, two courts: one e-mail, one subject without the activity, two codes, one `order.ics` with both', async () => {
      const first = await booking({ date: '2026-11-13', resource: 2, priceMinor: 32000 })
      const second = await booking({
        date: '2026-11-13',
        resource: 3,
        orderId: first.orderId,
        priceMinor: 32000,
      })
      const id = await queue('booking_confirmed', 'en', { orderId: first.orderId })

      const message = await sentOf(id)

      expect(sender.sent).toHaveLength(1)
      expect(message.subject).toBe('Booking confirmed: Fri 13 Nov 2026, 18:00')
      expect(message.text).toBe(
        [
          'Your booking is confirmed',
          'Hello,',
          'Squash · Kurt 2\nFri 13 Nov 2026, 18:00–19:00',
          'Squash · Kurt 3\nFri 13 Nov 2026, 18:00–19:00',
          `Price ${nbsp('CZK 640')} · pay at reception`,
          `My bookings: ${JIH_ORIGIN}/bookings`,
          FOOTER,
        ].join('\n\n'),
      )
      expect(message.html).toContain('Booking code · Kurt 2')
      expect(message.html).toContain('Booking code · Kurt 3')
      expect(message.inlineImages).toHaveLength(2)
      expect(message.inlineImages[0]?.content.equals(await qrOf(await tokenOf(first.bookingId)))).toBe(true)
      expect(message.inlineImages[1]?.content.equals(await qrOf(await tokenOf(second.bookingId)))).toBe(true)
      const ics = message.attachments[0]
      expect(ics?.filename).toBe('order.ics')
      expect(String(ics?.content).match(/BEGIN:VEVENT/g)).toHaveLength(2)
      expect(ics?.content).toContain(`UID:${first.bookingId}@jih`)
      expect(ics?.content).toContain(`UID:${second.bookingId}@jih`)
    })

    it('says "Zaplaceno" / "Paid" when every court is paid', async () => {
      const cs = await booking({ status: BookingStatus.confirmed_paid, priceMinor: 32000 })
      const en = await booking({ status: BookingStatus.confirmed_paid, priceMinor: 32000 })
      const csId = await queue('booking_confirmed', 'cs', { orderId: cs.orderId })
      const enId = await queue('booking_confirmed', 'en', { orderId: en.orderId })

      sender.reset()
      await task.run(NOW)

      expect(await stateOf(csId)).toMatchObject({ status: 'sent' })
      expect(await stateOf(enId)).toMatchObject({ status: 'sent' })
      const [csMail, enMail] = sender.sent
      expect(csMail?.text).toContain('\n\nZaplaceno\n\n')
      expect(enMail?.text).toContain('\n\nPaid\n\n')
      expect(csMail?.text).not.toContain('Cena')
    })

    it('lists only the live courts as they are now, with no price line once a court is gone', async () => {
      const kept = await booking({ resource: 2, priceMinor: 32000 })
      await booking({
        date: kept.date,
        resource: 3,
        orderId: kept.orderId,
        status: BookingStatus.cancelled,
        priceMinor: 32000,
      })
      const id = await queue('booking_confirmed', 'cs', { orderId: kept.orderId })

      const message = await sentOf(id)

      expect(message.text).toContain('Squash · Kurt 2')
      expect(message.text).not.toContain('Kurt 3')
      expect(message.text).not.toContain('Cena')
      expect(message.inlineImages).toHaveLength(1)
      expect(message.attachments[0]?.filename).toBe('booking.ics')
      expect(message.subject).toContain('Squash')
    })

    it('ends stale when nothing of the order is live', async () => {
      const { orderId } = await booking({ status: BookingStatus.cancelled })
      await expectStale(await queue('booking_confirmed', 'cs', { orderId }))
    })

    it('says no price when there is nothing to pay', async () => {
      const { orderId } = await booking()
      const message = await sentOf(await queue('booking_confirmed', 'cs', { orderId }))
      expect(message.text).not.toContain('zaplatíte')
    })

    it('never carries a customer name', async () => {
      const { orderId } = await booking({ priceMinor: 32000 })
      const message = await sentOf(await queue('booking_confirmed', 'cs', { orderId }))
      for (const name of ['Jana', 'Nováková']) {
        expect(message.text).not.toContain(name)
        expect(message.html).not.toContain(name)
      }
    })
  })

  describe('booking_reminder', () => {
    it('cs: the frame G-N5-reminder, with the caption about the profile and no `.ics`', async () => {
      const { orderId, bookingId, startsAt } = await booking({ date: '2026-11-19' })
      const id = await queue('booking_reminder', 'cs', { orderId, startsAt: startsAt.toISOString() })

      const message = await sentOf(id)

      expect(message.subject).toBe('Připomínka: Squash, čt 19. 11. 2026, 18:00')
      expect(message.text).toBe(
        [
          'Připomínáme vaši rezervaci',
          'Dobrý den,',
          'Squash · Kurt 2\nčt 19. 11. 2026, 18:00–19:00',
          `Moje rezervace: ${JIH_ORIGIN}/bookings/${bookingId}`,
          'Připomínky můžete vypnout v profilu.',
          FOOTER,
        ].join('\n\n'),
      )
      expect(message.inlineImages).toHaveLength(1)
      expect(message.attachments).toEqual([])
    })

    it('en: only the courts starting then get a line and a code', async () => {
      const first = await booking({ date: '2026-11-20', time: '18:00', resource: 2 })
      await booking({ date: '2026-11-20', time: '20:00', resource: 3, orderId: first.orderId })
      const id = await queue('booking_reminder', 'en', {
        orderId: first.orderId,
        startsAt: first.startsAt.toISOString(),
      })

      const message = await sentOf(id)

      expect(message.subject).toBe('Reminder: Squash, Fri 20 Nov 2026, 18:00')
      expect(message.text).toContain('A reminder of your booking')
      expect(message.text).toContain('You can turn reminders off in your profile.')
      expect(message.text).not.toContain('Kurt 3')
      expect(message.inlineImages).toHaveLength(1)
    })

    it('ends stale after the booking moved away from that start', async () => {
      const { orderId, startsAt } = await booking()
      const id = await queue('booking_reminder', 'cs', {
        orderId,
        startsAt: after(HOUR, startsAt).toISOString(),
      })
      await expectStale(id)
    })

    it('ends stale once the customer turned reminders off, as a row a restore brought back would', async () => {
      const { orderId, startsAt } = await booking()
      const id = await queue('booking_reminder', 'cs', { orderId, startsAt: startsAt.toISOString() })
      const setReminders = (reminderEmails: boolean) =>
        inCentre(db, JIH, (tx) =>
          tx.customerProfile.update({ where: { id: PEOPLE_IDS.jihCustomer }, data: { reminderEmails } }),
        )
      await setReminders(false)
      try {
        await expectStale(id)
      } finally {
        await setReminders(true)
      }
    })
  })

  describe('booking_cancelled', () => {
    it('cs: the frame G-N5-cancelled, with a fee and a way to book again', async () => {
      const { bookingId, date } = await booking({ date: '2026-11-26', status: BookingStatus.cancelled })
      const id = await queue('booking_cancelled', 'cs', { bookingId, feeMinor: 8000 })

      const message = await sentOf(id)

      expect(message.subject).toBe('Rezervace zrušena: Squash, čt 26. 11. 2026, 18:00')
      expect(message.text).toBe(
        [
          'Rezervace je zrušená',
          'Dobrý den,',
          'Squash · Kurt 2\nčt 26. 11. 2026, 18:00–19:00',
          `Storno poplatek: ${nbsp('80 Kč')}`,
          `Rezervovat znovu: ${JIH_ORIGIN}/book/${ACT.squash}?date=${date}`,
          FOOTER,
        ].join('\n\n'),
      )
      expect(message.inlineImages).toEqual([])
      expect(message.attachments).toEqual([])
    })

    it('en: a fee of 0 has no fee line, and nothing about refunds', async () => {
      const { bookingId } = await booking({ date: '2026-11-27', status: BookingStatus.cancelled })
      const id = await queue('booking_cancelled', 'en', { bookingId, feeMinor: 0 })

      const message = await sentOf(id)

      expect(message.subject).toBe('Booking cancelled: Squash, Fri 27 Nov 2026, 18:00')
      expect(message.text).toContain('Your booking is cancelled')
      expect(message.text).toContain('Book again: ')
      expect(message.text).not.toContain('fee')
      expect(message.text.toLowerCase()).not.toContain('refund')
    })

    it('ends stale if the booking is somehow not cancelled', async () => {
      const { bookingId } = await booking()
      await expectStale(await queue('booking_cancelled', 'cs', { bookingId, feeMinor: 0 }))
    })
  })

  describe('booking_moved', () => {
    const moved = async (date: string, opts: { from: number; to: number } | null = null) => {
      const made = await booking({ date, time: '19:00', resource: 3 })
      await inCentre(db, JIH, (tx) =>
        tx.bookingEvent.create({
          data: {
            centreId: JIH,
            bookingId: made.bookingId,
            kind: 'moved',
            actorKind: 'staff',
            details: {
              fromResourceId: court(2),
              fromStartsAt: jihAt(date, '18:00').toISOString(),
              fromEndsAt: jihAt(date, '19:00').toISOString(),
              fromTotalMinor: opts?.from ?? 32000,
              toTotalMinor: opts?.to ?? 32000,
              revision: 1,
            },
          },
        }),
      )
      await inCentre(db, JIH, (tx) =>
        tx.orderLine.create({
          data: {
            centreId: JIH,
            orderId: made.orderId,
            bookingId: made.bookingId,
            kind: 'court_time',
            revision: 1,
            quantity: 1,
            unitPriceMinor: opts?.to ?? 32000,
            amountMinor: opts?.to ?? 32000,
            vatRateBp: 0,
          },
        }),
      )
      return made
    }

    const queueMoved = (language: Language, bookingId: string, revision: number) =>
      queue('booking_moved', language, { bookingId, revision })

    it('cs: the frame G-N5-moved: Nově and Původně, the new price, its code, and an `.ics` with the same UID', async () => {
      const { bookingId } = await moved('2026-11-12', { from: 32000, to: 40000 })
      const id = await queueMoved('cs', bookingId, 1)

      const message = await sentOf(id)

      expect(message.subject).toBe('Rezervace přesunuta: Squash, čt 12. 11. 2026, 19:00')
      expect(message.text).toBe(
        [
          'Rezervace je přesunutá',
          'Dobrý den,',
          'Nově\nSquash · Kurt 3\nčt 12. 11. 2026, 19:00–20:00',
          'Původně\nSquash · Kurt 2\nčt 12. 11. 2026, 18:00–19:00',
          `Nová cena: ${nbsp('400 Kč')}`,
          `Moje rezervace: ${JIH_ORIGIN}/bookings/${bookingId}`,
          FOOTER,
        ].join('\n\n'),
      )
      expect(message.html).toContain('Kód zůstává stejný.')
      expect(message.inlineImages[0]?.content.equals(await qrOf(await tokenOf(bookingId)))).toBe(true)
      expect(message.attachments[0]?.filename).toBe('booking.ics')
      expect(message.attachments[0]?.content).toContain(`UID:${bookingId}@jih`)
      expect(message.attachments[0]?.content).toContain('SEQUENCE:1\r\n')
    })

    it('en: the same price says nothing about the price', async () => {
      const { bookingId } = await moved('2026-11-13')
      const id = await queueMoved('en', bookingId, 1)

      const message = await sentOf(id)

      expect(message.subject).toBe('Booking moved: Squash, Fri 13 Nov 2026, 19:00')
      expect(message.text).toContain('Your booking has moved')
      expect(message.text).toContain('Now\nSquash · Kurt 3\nFri 13 Nov 2026, 19:00–20:00')
      expect(message.text).toContain('Was\nSquash · Kurt 2\nFri 13 Nov 2026, 18:00–19:00')
      expect(message.text).not.toContain('New price')
      expect(message.html).toContain('The code stays the same.')
    })

    it('an earlier revision ends stale: the later row carries the current time', async () => {
      const { bookingId } = await moved(freshDay())
      await expectStale(await queueMoved('cs', bookingId, 0))
    })
  })

  describe('booking_expired', () => {
    it('cs: the frame G-N5-expired, with the court line (orchestrator decision 1)', async () => {
      const { orderId, date } = await booking({ date: '2026-11-19', status: BookingStatus.expired, resource: 4 })
      const id = await queue('booking_expired', 'cs', { orderId })

      const message = await sentOf(id)

      expect(message.subject).toBe('Rezervace vypršela: Squash, čt 19. 11. 2026, 18:00')
      expect(message.text).toBe(
        [
          'Rezervace vypršela',
          'Dobrý den,',
          'Squash · Kurt 4\nčt 19. 11. 2026, 18:00–19:00',
          'Rezervaci se nepodařilo včas dokončit, proto jsme čas uvolnili. Pokud je stále volný, můžete ho rezervovat znovu.',
          `Rezervovat: ${JIH_ORIGIN}/book/${ACT.squash}?date=${date}`,
          FOOTER,
        ].join('\n\n'),
      )
      expect(message.inlineImages).toEqual([])
    })

    it('en', async () => {
      const { orderId } = await booking({ date: '2026-11-20', status: BookingStatus.expired, resource: 4 })

      const message = await sentOf(await queue('booking_expired', 'en', { orderId }))

      expect(message.subject).toBe('Booking expired: Squash, Fri 20 Nov 2026, 18:00')
      expect(message.text).toContain('Your booking expired')
      expect(message.text).toContain(
        "The booking wasn't completed in time, so the time was released. If it's still free, you can book it again.",
      )
      expect(message.text).toContain('Book: ')
    })

    it('ends stale when the booker has rebooked the same time on the same court', async () => {
      const date = freshDay()
      const { orderId } = await booking({ date, status: BookingStatus.expired, resource: 4 })
      await booking({ date, resource: 4 })
      await expectStale(await queue('booking_expired', 'cs', { orderId }))
    })

    it('someone else rebooking it does not stop the e-mail', async () => {
      const date = freshDay()
      const { orderId } = await booking({ date, status: BookingStatus.expired, resource: 4 })
      await booking({ date, resource: 4, profileId: WATCHER })
      const message = await sentOf(await queue('booking_expired', 'cs', { orderId }))
      expect(message.subject).toContain('Rezervace vypršela')
    })
  })

  describe('resource_closure', () => {
    const closed = async (date: string, resource = 5) => {
      const made = await booking({ date, resource })
      const closure = await inCentre(db, JIH, (tx) =>
        tx.resourceClosure.create({
          data: {
            centreId: JIH,
            resourceId: court(resource),
            startsAt: jihAt(date, '17:00'),
            endsAt: jihAt(date, '20:00'),
            reasonKind: 'repair',
            reason: 'Staff-only reason of the closure',
          },
          select: { id: true },
        }),
      )
      return { ...made, closureId: closure.id }
    }

    it('cs: the frame G-N5-closure, with the reception line and never the staff reason', async () => {
      const { bookingId, closureId } = await closed('2026-11-26')
      const id = await queue('resource_closure', 'cs', { closureId, bookingId })

      const message = await sentOf(id)

      expect(message.subject).toBe('Kurt bude zavřený: Squash, čt 26. 11. 2026, 18:00')
      expect(message.text).toBe(
        [
          'Kurt bude v čase vaší rezervace zavřený',
          'Dobrý den,',
          'Squash · Kurt 5\nčt 26. 11. 2026, 18:00–19:00',
          'Rezervace zůstává platná. Recepce ji přesune, nebo zruší bez poplatku.',
          'Recepce: +420 500 100 200, recepce@sportcentrum-jih.cz',
          FOOTER,
        ].join('\n\n'),
      )
      expect(message.html).not.toContain('Staff-only')
      expect(message.text).not.toContain('Staff-only')
    })

    it('en, and with no contact the line is dropped', async () => {
      const { bookingId, closureId } = await closed('2026-11-27')
      const site = await inCentre(db, JIH, (tx) =>
        tx.centreSite.update({
          where: { centreId: JIH },
          data: { contactEmail: null, contactPhoneE164: null },
          select: { id: true },
        }),
      )
      expect(site.id).toBeDefined()
      try {
        const message = await sentOf(await queue('resource_closure', 'en', { closureId, bookingId }))

        expect(message.subject).toBe('Court closed: Squash, Fri 27 Nov 2026, 18:00')
        expect(message.text).toContain('The court will be closed during your booking')
        expect(message.text).toContain('Your booking stays valid. Reception will move it, or cancel it free of charge.')
        expect(message.text).not.toContain('Reception:')
        expect(message.replyTo).toBeNull()
      } finally {
        await inCentre(db, JIH, (tx) =>
          tx.centreSite.update({
            where: { centreId: JIH },
            data: { contactEmail: 'recepce@sportcentrum-jih.cz', contactPhoneE164: '+420500100200' },
          }),
        )
      }
    })

    it('ends stale once the closure is deleted', async () => {
      const { bookingId, closureId } = await closed(freshDay())
      await inCentre(db, JIH, (tx) => tx.resourceClosure.update({ where: { id: closureId }, data: { deletedAt: NOW } }))
      await expectStale(await queue('resource_closure', 'cs', { closureId, bookingId }))
    })
  })

  describe('watch_slot_free', () => {
    const watchOn = (date: string, part: 'all_day' | 'afternoon' | 'evening' = 'evening') =>
      inCentre(db, JIH, async (tx) => {
        const { id } = await tx.bookingWatch.create({
          data: {
            centreId: JIH,
            customerProfileId: WATCHER,
            activityId: ACT.squash,
            date: fromLocalDate(date),
            part,
          },
          select: { id: true },
        })
        return id
      })

    const freed = async (date: string, watchId: string, language: Language = 'cs', resource = 6) => {
      const freedBooking = await booking({ date, resource, status: BookingStatus.cancelled })
      const id = await queue(
        'watch_slot_free',
        language,
        {
          watchId,
          bookingId: freedBooking.bookingId,
          resourceId: court(resource),
          startsAt: freedBooking.startsAt.toISOString(),
          endsAt: freedBooking.endsAt.toISOString(),
        },
        {
          profileId: WATCHER,
          dedupeKey: `watch_slot_free:${watchId}:${freedBooking.bookingId}:0`,
        },
      )
      return { ...freedBooking, id }
    }

    it('cs: the frame G-N5-watch: the day and part, and the link opens that day', async () => {
      const date = '2026-11-12'
      const { id } = await freed(date, await watchOn(date))

      const message = await sentOf(id)

      expect(message.subject).toBe('Uvolnil se čas: Squash, čt 12. 11. 2026')
      expect(message.text).toBe(
        [
          'V hlídaném čase se něco uvolnilo',
          'Dobrý den,',
          'Squash, čt 12. 11. 2026 večer.',
          'Termín tím nedržíme: kdo dřív rezervuje, ten hraje.',
          `Rezervovat: ${JIH_ORIGIN}/book/${ACT.squash}?date=${date}`,
          FOOTER,
        ].join('\n\n'),
      )
    })

    it('en, and a whole-day watch names no part', async () => {
      const date = '2026-11-13'
      const { id } = await freed(date, await watchOn(date, 'all_day'), 'en')

      const message = await sentOf(id)

      expect(message.subject).toBe('A time opened up: Squash, Fri 13 Nov 2026')
      expect(message.text).toContain('A time opened up while you were watching')
      expect(message.text).toContain('Squash, Fri 13 Nov 2026.')
      expect(message.text).toContain('Watching does not hold a time: whoever books first plays.')
    })

    it('ends stale once another booking has taken the time', async () => {
      const date = freshDay()
      const row = await freed(date, await watchOn(date))
      await booking({ date, resource: 6 })
      await expectStale(row.id)
    })

    it('reads an expired order form from the order: its windows never change', async () => {
      const date = freshDay()
      const watchId = await watchOn(date)
      const { orderId } = await booking({ date, resource: 7, status: BookingStatus.expired })
      const id = await queue(
        'watch_slot_free',
        'cs',
        { watchId, orderId },
        { profileId: WATCHER, dedupeKey: `watch_slot_free:${watchId}:order:${orderId}` },
      )

      expect((await sentOf(id)).subject).toContain('Uvolnil se čas')
    })

    it('a row in the old format, with no window, ends stale', async () => {
      const date = freshDay()
      const watchId = await watchOn(date)
      await expectStale(
        await queue('watch_slot_free', 'cs', { watchId, bookingId: randomUUID() }, { profileId: WATCHER }),
      )
    })

    describe('at most one e-mail per 15 minutes per watch (design §14.1 call 5, deferred)', () => {
      const sentAgo = (id: string, minutes: number) =>
        inCentre(db, JIH, (tx) =>
          tx.notificationOutbox.update({ where: { id }, data: { sentAt: after(-minutes * MINUTE) } }),
        )
      const deferredOf = (id: string) =>
        inCentre(db, JIH, (tx) =>
          tx.notificationOutbox.findUniqueOrThrow({
            where: { id },
            select: { status: true, outcome: true, attempts: true, sendAfter: true, claimedAt: true },
          }),
        )
      /** The first e-mail went out 14 minutes ago, and a second time was freed since: it waits for the last minute. */
      const waiting = async () => {
        const date = freshDay()
        const watchId = await watchOn(date)
        const first = await freed(date, watchId, 'cs', 6)
        await sentOf(first.id)
        await sentAgo(first.id, 14)
        const second = await freed(date, watchId, 'cs', 7)
        sender.reset()
        await task.run(NOW)
        expect(sender.attempts).toEqual([])
        return { date, watchId, first, second }
      }

      it('inside the limit: back to pending until the limit ends, no attempt used; then it is sent', async () => {
        const { second } = await waiting()
        expect(await deferredOf(second.id)).toEqual({
          status: OutboxStatus.pending,
          outcome: null,
          attempts: 0,
          sendAfter: after(MINUTE),
          claimedAt: null,
        })

        sender.reset()
        await task.run(after(MINUTE - 1))
        expect(sender.attempts).toEqual([])

        expect((await sentOf(second.id, after(MINUTE))).subject).toContain('Uvolnil se čas')
      })

      it('the first time retaken meanwhile, the second still free: the watcher still hears of it', async () => {
        const { date, second } = await waiting()
        await booking({ date, resource: 6 })
        expect((await sentOf(second.id, after(MINUTE))).subject).toContain('Uvolnil se čas')
      })

      it('the time retaken while it waited: stale, nothing sent', async () => {
        const { date, second } = await waiting()
        await booking({ date, resource: 7 })
        await expectStale(second.id, after(MINUTE))
      })

      it('already taken inside the limit: stale at once, not deferred', async () => {
        const date = freshDay()
        const watchId = await watchOn(date)
        const first = await freed(date, watchId, 'cs', 6)
        await sentOf(first.id)
        const second = await freed(date, watchId, 'cs', 7)
        await booking({ date, resource: 7 })
        await expectStale(second.id)
      })

      it('past the limit: sent at once', async () => {
        const date = freshDay()
        const watchId = await watchOn(date)
        const first = await freed(date, watchId, 'cs', 6)
        await sentOf(first.id)
        await sentAgo(first.id, 16)
        const second = await freed(date, watchId, 'cs', 7)
        expect((await sentOf(second.id)).subject).toContain('Uvolnil se čas')
      })

      it('three rows due together: one e-mail per 15 minutes, none lost while the times stay free', async () => {
        const date = freshDay()
        const watchId = await watchOn(date)
        for (const resource of [6, 7, 8]) await freed(date, watchId, 'cs', resource)
        const sentAt = async (now: Date) => {
          sender.reset()
          await task.run(now)
          return sender.sent.length
        }
        expect(await sentAt(NOW)).toBe(1)
        expect(await sentAt(after(14 * MINUTE))).toBe(0)
        expect(await sentAt(after(15 * MINUTE))).toBe(1)
        expect(await sentAt(after(30 * MINUTE))).toBe(1)
        expect(await sentAt(after(45 * MINUTE))).toBe(0)
      })
    })

    it('another watch of the same customer does not count against the 15 minutes', async () => {
      const date = freshDay()
      const first = await freed(date, await watchOn(date), 'cs', 6)
      await sentOf(first.id)
      const otherDate = freshDay()
      const other = await freed(otherDate, await watchOn(otherDate), 'cs', 7)
      expect((await sentOf(other.id)).subject).toContain('Uvolnil se čas')
    })

    it('a watcher blocked online gets nothing (ADR-0064)', async () => {
      const date = freshDay()
      const { id } = await freed(date, await watchOn(date))
      await inCentre(db, JIH, async (tx) =>
        tx.customerProfile.update({
          where: { id: WATCHER },
          data: {
            blockedAt: NOW,
            blockReason: 'Neplatí.',
            blockedByStaffId: (await tx.staffMember.findFirstOrThrow({ where: { centreId: JIH } })).id,
          },
        }),
      )
      try {
        await expectStale(id)
      } finally {
        await inCentre(db, JIH, (tx) =>
          tx.customerProfile.update({
            where: { id: WATCHER },
            data: { blockedAt: null, blockReason: null, blockedByStaffId: null },
          }),
        )
      }
    })
  })

  describe('student_status_expiry (plan P1, frame G-N5-student)', () => {
    const member = (validUntil: string | null, validFrom = '2026-01-01') =>
      inCentre(db, JIH, async (tx) => {
        const { id } = await tx.customerGroupMembership.create({
          data: {
            centreId: JIH,
            groupId: GROUP,
            customerProfileId: JANA,
            source: GroupMembershipSource.desk_verified,
            validFrom: fromLocalDate(validFrom),
            validUntil: validUntil === null ? null : fromLocalDate(validUntil),
          },
          select: { id: true },
        })
        return id
      })
    const dropMemberships = () =>
      inCentre(db, JIH, (tx) => tx.customerGroupMembership.deleteMany({ where: { centreId: JIH, groupId: GROUP } }))
    const queueStudent = (language: Language, membershipId: number, validUntil: string) =>
      queue('student_status_expiry', language, { membershipId, groupId: GROUP, validUntil })

    afterEach(dropMemberships)

    it('cs', async () => {
      const id = await queueStudent('cs', await member('2027-09-30'), '2027-09-30')

      const message = await sentOf(id)

      expect(message.subject).toBe('Studentský status končí 30. 9. 2027')
      expect(message.text).toBe(
        ['Studentský status končí 30. 9. 2027', 'Dobrý den,', 'Prodloužíte ho na recepci.', FOOTER].join('\n\n'),
      )
    })

    it('en', async () => {
      const id = await queueStudent('en', await member('2027-09-30'), '2027-09-30')

      const message = await sentOf(id)

      expect(message.subject).toBe('Your student status ends on 30 Sep 2027')
      expect(message.text).toBe(
        ['Your student status ends on 30 Sep 2027', 'Hello,', 'You can renew it at reception.', FOOTER].join('\n\n'),
      )
    })

    it('ends stale when the date changed in place', async () => {
      const membershipId = await member('2027-09-30')
      await expectStale(await queueStudent('cs', membershipId, '2027-06-30'))
    })

    it('ends stale when the membership is revoked', async () => {
      const membershipId = await member('2027-09-30')
      await inCentre(db, JIH, (tx) =>
        tx.customerGroupMembership.update({ where: { id: membershipId }, data: { revokedAt: after(-MINUTE) } }),
      )
      await expectStale(await queueStudent('cs', membershipId, '2027-09-30'))
    })

    it('ends stale when a later membership renewed the status', async () => {
      const membershipId = await member('2027-09-30')
      await member('2028-09-30', '2027-10-01')
      await expectStale(await queueStudent('cs', membershipId, '2027-09-30'))
    })
  })

  describe('another centre', () => {
    it('sever: English, EUR, no logo, the name as text, and a yellow button with dark text', async () => {
      const startsAt = jihAt(freshDay(), '18:00')
      const { orderId, bookingId } = await inCentre(db, SEVER, async (tx) => {
        const made = await ownerBooking(tx, {
          centreId: SEVER,
          profileId: SEVER_CUSTOMER,
          activityId: ACT.severTennis,
          resourceId: SEVER_COURT,
          startsAt,
          endsAt: after(HOUR, startsAt),
          status: BookingStatus.confirmed_unpaid,
          currency: 'EUR',
        })
        await tx.orderLine.create({
          data: {
            centreId: SEVER,
            orderId: made.orderId,
            bookingId: made.bookingId,
            kind: 'court_time',
            quantity: 1,
            unitPriceMinor: 1600,
            amountMinor: 1600,
            vatRateBp: 0,
          },
        })
        return made
      })
      const id = await queue('booking_confirmed', 'en', { orderId }, { centreId: SEVER, profileId: SEVER_CUSTOMER })

      const message = await sentOf(id, NOW, SEVER)

      expect(message.from.name).toBe('Sportcentrum Sever')
      expect(message.text).toContain('Price €16 · pay at reception')
      expect(message.html).not.toContain('api/files')
      expect(message.html).toContain('bgcolor="#F5D547"')
      expect(message.attachments[0]?.content).toContain(`UID:${bookingId}@sever`)
    })

    it("a payload naming another centre's booking is unreadable under RLS: stale, never its data (§11.1)", async () => {
      const startsAt = jihAt(freshDay(), '18:00')
      const { orderId } = await inCentre(db, SEVER, (tx) =>
        ownerBooking(tx, {
          centreId: SEVER,
          profileId: SEVER_CUSTOMER,
          activityId: ACT.severTennis,
          resourceId: SEVER_COURT,
          startsAt,
          endsAt: after(HOUR, startsAt),
          status: BookingStatus.confirmed_unpaid,
          currency: 'EUR',
        }),
      )
      await expectStale(await queue('booking_confirmed', 'cs', { orderId }))
    })

    it('skript: its name stays text in the HTML and the text part, and one From (XC-19)', async () => {
      const groupId = randomUUID()
      const { profileId, membershipId } = await inCentre(db, SKRIPT, async (tx) => {
        const profile = await tx.customerProfile.create({
          data: { centreId: SKRIPT, language: 'cs', emailNormalized: 'skript-customer@example.com' },
          select: { id: true },
        })
        await tx.customerGroup.create({
          data: {
            id: groupId,
            centreId: SKRIPT,
            name: 'Studenti',
            sortOrder: 1,
            joinRule: GroupJoinRule.desk_verified,
            validityKind: GroupValidityKind.document,
          },
        })
        const membership = await tx.customerGroupMembership.create({
          data: {
            centreId: SKRIPT,
            groupId,
            customerProfileId: profile.id,
            source: GroupMembershipSource.desk_verified,
            validFrom: fromLocalDate('2026-01-01'),
            validUntil: fromLocalDate('2027-09-30'),
          },
          select: { id: true },
        })
        return { profileId: profile.id, membershipId: membership.id }
      })
      const id = await queue(
        'student_status_expiry',
        'cs',
        { membershipId, groupId, validUntil: '2027-09-30' },
        { centreId: SKRIPT, profileId },
      )

      const message = await sentOf(id, NOW, SKRIPT)

      expect(message.from.name).toBe('Sportcentrum <script>alert(1)</script>')
      expect(message.html).not.toContain('<script')
      expect(message.html).toContain('Sportcentrum &lt;script&gt;alert(1)&lt;/script&gt;')
      expect(message.text).toContain('Sportcentrum <script>alert(1)</script>')
    })
  })

  describe('malformed rows', () => {
    it.each([
      ['booking_confirmed', {}],
      ['booking_reminder', { orderId: 'x' }],
      ['booking_cancelled', {}],
      ['booking_moved', { bookingId: randomUUID() }],
      ['booking_expired', {}],
      ['resource_closure', { closureId: randomUUID() }],
      ['watch_slot_free', {}],
      ['student_status_expiry', {}],
    ] as const)('%s with a payload the writer never writes ends stale', async (kind, payload) => {
      await expectStale(await queue(kind, 'cs', payload))
    })
  })

  describe('times (design §2.5, ADR-0037)', () => {
    it('renders a 24:00 end', () => {
      const span = { startsAt: jihAt('2026-12-01', '23:00'), endsAt: jihAt('2026-12-02', '00:00') }
      expect(mailSpan(span, PRAGUE, 'cs')).toBe('út 1. 12. 2026, 23:00–24:00')
      expect(mailSpan(span, PRAGUE, 'en')).toBe('Tue 1 Dec 2026, 23:00–24:00')
    })

    it('renders the wall clock on a DST day, both ways', () => {
      expect(
        mailSpan(
          { startsAt: new Date('2026-03-29T00:30:00.000Z'), endsAt: new Date('2026-03-29T01:30:00.000Z') },
          PRAGUE,
          'cs',
        ),
      ).toBe('ne 29. 3. 2026, 1:30–3:30')
      expect(
        mailSpan(
          { startsAt: new Date('2026-10-25T00:30:00.000Z'), endsAt: new Date('2026-10-25T01:30:00.000Z') },
          PRAGUE,
          'en',
        ),
      ).toBe('Sun 25 Oct 2026, 2:30–2:30')
    })

    it("takes the subject's when from the start only", () => {
      expect(mailStart(jihAt('2026-11-12', '18:00'), PRAGUE, 'cs')).toBe('čt 12. 11. 2026, 18:00')
    })
  })

  describe('isStillTrue (design §2.3, both sides)', () => {
    const LATER = after(HOUR)
    const EARLIER = after(-HOUR)
    const WINDOW = { resourceId: 'r', startsAt: LATER, endsAt: after(2 * HOUR) }
    const OTHER_TIME = { resourceId: 'r', startsAt: after(3 * HOUR), endsAt: after(4 * HOUR) }
    const WATCH = { date: '2026-11-10', today: '2026-11-10', blockedOnline: false }
    const FREE = { endsAt: LATER, taken: false }

    type Case<K extends BookingMailKind> = readonly [K, string, MailFacts[K], boolean]
    const cases: readonly (
      | Case<'booking_confirmed'>
      | Case<'booking_reminder'>
      | Case<'booking_cancelled'>
      | Case<'booking_moved'>
      | Case<'booking_expired'>
      | Case<'resource_closure'>
      | Case<'watch_slot_free'>
    )[] = [
      [
        'booking_confirmed',
        'a live court to come',
        { bookings: [{ status: 'confirmed_unpaid', endsAt: LATER }] },
        true,
      ],
      [
        'booking_confirmed',
        'a checked-in court still on',
        { bookings: [{ status: 'checked_in', endsAt: LATER }] },
        true,
      ],
      [
        'booking_confirmed',
        'a live court that has ended',
        { bookings: [{ status: 'confirmed_paid', endsAt: EARLIER }] },
        false,
      ],
      ['booking_confirmed', 'every court cancelled', { bookings: [{ status: 'cancelled', endsAt: LATER }] }, false],
      [
        'booking_reminder',
        'starts then, in the future',
        { startsAt: LATER, bookings: [{ status: 'confirmed_unpaid', startsAt: LATER }] },
        true,
      ],
      [
        'booking_reminder',
        'the start has passed',
        { startsAt: EARLIER, bookings: [{ status: 'confirmed_unpaid', startsAt: EARLIER }] },
        false,
      ],
      [
        'booking_reminder',
        'moved to another start',
        { startsAt: LATER, bookings: [{ status: 'confirmed_unpaid', startsAt: EARLIER }] },
        false,
      ],
      [
        'booking_reminder',
        'cancelled',
        { startsAt: LATER, bookings: [{ status: 'cancelled', startsAt: LATER }] },
        false,
      ],
      [
        'booking_reminder',
        'already checked in',
        { startsAt: LATER, bookings: [{ status: 'checked_in', startsAt: LATER }] },
        false,
      ],
      ['booking_cancelled', 'cancelled', { status: 'cancelled' }, true],
      ['booking_cancelled', 'not cancelled', { status: 'confirmed_paid' }, false],
      [
        'booking_moved',
        'the latest revision',
        { status: 'confirmed_paid', endsAt: LATER, revision: 2, latestRevision: 2 },
        true,
      ],
      [
        'booking_moved',
        'an earlier revision',
        { status: 'confirmed_paid', endsAt: LATER, revision: 1, latestRevision: 2 },
        false,
      ],
      [
        'booking_moved',
        'has ended',
        { status: 'confirmed_paid', endsAt: EARLIER, revision: 2, latestRevision: 2 },
        false,
      ],
      [
        'booking_moved',
        'checked in meanwhile',
        { status: 'checked_in', endsAt: LATER, revision: 2, latestRevision: 2 },
        false,
      ],
      [
        'booking_expired',
        'expired, to come, not rebooked',
        { bookings: [{ status: 'expired', startsAt: LATER }], rebooked: false },
        true,
      ],
      ['booking_expired', 'rebooked', { bookings: [{ status: 'expired', startsAt: LATER }], rebooked: true }, false],
      [
        'booking_expired',
        'has started',
        { bookings: [{ status: 'expired', startsAt: EARLIER }], rebooked: false },
        false,
      ],
      [
        'booking_expired',
        'one court not expired',
        {
          bookings: [
            { status: 'expired', startsAt: LATER },
            { status: 'held', startsAt: LATER },
          ],
          rebooked: false,
        },
        false,
      ],
      ['booking_expired', 'no bookings', { bookings: [], rebooked: false }, false],
      [
        'resource_closure',
        'overlapping',
        { closure: WINDOW, booking: { ...WINDOW, status: 'confirmed_unpaid' } },
        true,
      ],
      [
        'resource_closure',
        'closure deleted',
        { closure: null, booking: { ...WINDOW, status: 'confirmed_unpaid' } },
        false,
      ],
      [
        'resource_closure',
        'no longer overlapping',
        { closure: OTHER_TIME, booking: { ...WINDOW, status: 'confirmed_unpaid' } },
        false,
      ],
      [
        'resource_closure',
        'moved to another court',
        { closure: { ...WINDOW, resourceId: 'other' }, booking: { ...WINDOW, status: 'confirmed_unpaid' } },
        false,
      ],
      ['resource_closure', 'cancelled', { closure: WINDOW, booking: { ...WINDOW, status: 'cancelled' } }, false],
      [
        'resource_closure',
        'has ended',
        {
          closure: { ...WINDOW, startsAt: after(-2 * HOUR) },
          booking: { ...WINDOW, startsAt: after(-2 * HOUR), endsAt: EARLIER, status: 'confirmed_unpaid' },
        },
        false,
      ],
      ['watch_slot_free', 'free, today', { watch: WATCH, windows: [FREE] }, true],
      ['watch_slot_free', 'watch deleted', { watch: null, windows: [FREE] }, false],
      ['watch_slot_free', 'the date has passed', { watch: { ...WATCH, date: '2026-11-09' }, windows: [FREE] }, false],
      ['watch_slot_free', 'blocked online', { watch: { ...WATCH, blockedOnline: true }, windows: [FREE] }, false],
      [
        'watch_slot_free',
        'the window has ended',
        { watch: WATCH, windows: [{ endsAt: EARLIER, taken: false }] },
        false,
      ],
      ['watch_slot_free', 'taken', { watch: WATCH, windows: [{ endsAt: LATER, taken: true }] }, false],
      [
        'watch_slot_free',
        'one of two windows still free',
        { watch: WATCH, windows: [{ endsAt: LATER, taken: true }, FREE] },
        true,
      ],
    ]

    it.each(cases)('%s: %s', (kind, _name, facts, expected) => {
      expect(isStillTrue(kind as 'booking_cancelled', facts as MailFacts['booking_cancelled'], NOW)).toBe(expected)
    })

    it.each([
      ['never sent', null, null],
      ['sent 14 minutes ago', after(-14 * MINUTE), after(MINUTE)],
      ['sent exactly 15 minutes ago', after(-15 * MINUTE), null],
      ['sent 16 minutes ago', after(-16 * MINUTE), null],
    ])('watchMailDueAt: %s', (_name, lastSentAt, expected) => {
      expect(watchMailDueAt(lastSentAt, NOW)).toEqual(expected)
    })
  })
})
