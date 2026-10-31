import { INestApplicationContext } from '@nestjs/common'

import { NotificationOutcome, OutboxStatus } from '../../generated/prisma'
import { seedBookings } from '../../prisma/seed/booking.seed'
import { CATALOGUE_IDS, seedCatalogue } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS, seedCentres } from '../../prisma/seed/centres.seed'
import { seedCustomers } from '../../prisma/seed/customers.seed'
import { seedIdentities } from '../../prisma/seed/identities.seed'
import { seedNotifications } from '../../prisma/seed/notifications.seed'
import { NOTIFICATION_IDS, PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { seedPricing } from '../../prisma/seed/pricing.seed'
import { BookingReminders } from '../../src/booking/notifications/booking-reminders'
import { NotificationsCronModule } from '../../src/notifications/cron/notifications-cron.module'
import { NotificationsSendTask } from '../../src/notifications/cron/notifications-send.task'
import { MAIL_SENDER } from '../../src/notifications/mail/mail-sender.port'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { TenantDb } from '../../src/tenancy/tenant-db.service'
import { createTestTaskContext } from '../create-app'
import { inCentre } from '../utils/centre.utils'
import { FakeMailSender } from '../utils/fake-mail-sender'
import { queueRows, rowState } from '../utils/notifications.utils'

const JIH = CENTRE_IDS.jih
const SEVER = CENTRE_IDS.sever
const MINUTE = 60_000
const orderOf = (bookingId: string) => `5e2d${bookingId.slice(4)}`
const EVA_ORDER = orderOf(NOTIFICATION_IDS.eva)
const JOHN_ORDER = orderOf(NOTIFICATION_IDS.john)

/** The whole outbox, as the owner, sorted by dedupe key. */
const outbox = async (db: ExtendedPrismaClient, centreId: string) =>
  inCentre(db, centreId, (tx) =>
    tx.notificationOutbox.findMany({
      where: { centreId },
      select: {
        dedupeKey: true,
        status: true,
        outcome: true,
        attempts: true,
        createdAt: true,
        language: true,
        recipientProfileId: true,
      },
      orderBy: { dedupeKey: 'asc' },
    }),
  )

const pendingKeys = async (db: ExtendedPrismaClient, centreId: string) =>
  (await outbox(db, centreId)).filter((row) => row.status === OutboxStatus.pending).map((row) => row.dedupeKey)

const closureKey = (bookingNo: number) =>
  `resource_closure:${CATALOGUE_IDS.closures.squashKurt4Floor}:b00c0000-0000-4000-8000-00000001${String(bookingNo).padStart(4, '0')}`

/** The e-mail scenarios (notifications design §9) with the real worker and sources, and the fake sender. */
describe('Notifications seed', () => {
  let context: INestApplicationContext
  let db: ExtendedPrismaClient
  const sender = new FakeMailSender()

  const seedAll = async () => {
    await seedCentres(db)
    await seedIdentities(db)
    await seedCatalogue(db)
    await seedPricing(db)
    await seedBookings(db)
    await seedCustomers(db)
    await seedNotifications(db)
  }

  beforeAll(async () => {
    ;({ context, db } = await createTestTaskContext(NotificationsCronModule, undefined, [
      { provide: MAIL_SENDER, useValue: sender },
    ]))
    await seedAll()
  }, 300_000)

  afterAll(async () => {
    await context.close()
  })

  beforeEach(() => {
    sender.reset()
  })

  it('queues the stories of the table: confirmations and the closures, and nothing else', async () => {
    expect(await pendingKeys(db, JIH)).toEqual(
      [
        `booking_confirmed:${EVA_ORDER}`,
        `booking_confirmed:${JOHN_ORDER}`,
        `booking_confirmed:${orderOf(NOTIFICATION_IDS.walkIn)}`,
        closureKey(14),
        closureKey(15),
      ].sort(),
    )
    expect(await pendingKeys(db, SEVER)).toEqual([`booking_confirmed:${orderOf(NOTIFICATION_IDS.sever)}`])
    const john = (await outbox(db, JIH)).find((row) => row.dedupeKey === `booking_confirmed:${JOHN_ORDER}`)
    expect(john).toEqual(expect.objectContaining({ language: 'en', recipientProfileId: PEOPLE_IDS.johnSmith }))
  })

  it('leaves due only the two reminders of the story, at any lead the sweep can have', async () => {
    const reminders = new BookingReminders()
    const tenantDb = context.get(TenantDb, { strict: false })
    const now = new Date()
    // The sweep's filter is row level security, so as the task runs it, not as the owner.
    const written = await tenantDb.run(JIH, (tx) => reminders.writeDue(tx, { id: JIH, lead: 48 }, now))
    expect(written).toBe(2)
    expect(await pendingKeys(db, JIH)).toEqual(
      expect.arrayContaining([
        expect.stringMatching(new RegExp(`^booking_reminder:${EVA_ORDER}:\\d+$`)),
        expect.stringMatching(new RegExp(`^booking_reminder:${JOHN_ORDER}:\\d+$`)),
      ]),
    )
    expect(await tenantDb.run(JIH, (tx) => reminders.writeDue(tx, { id: JIH, lead: 168 }, now))).toBe(0)
    expect(await tenantDb.run(SEVER, (tx) => reminders.writeDue(tx, { id: SEVER, lead: 168 }, now))).toBe(0)
  })

  it('a worker run sends the table: every story one e-mail, none for the walk-in, who has no address', async () => {
    await context.get(NotificationsSendTask).run()

    const sent = sender.sent.map(({ to, subject }) => `${to} ${subject.slice(0, subject.indexOf(':'))}`)
    expect(sent.sort()).toEqual([
      'eva.svobodova@example.com Připomínka',
      'eva.svobodova@example.com Rezervace potvrzena',
      'john.smith@example.com Booking confirmed',
      'john.smith@example.com Reminder',
      'martin.kratky@example.com Kurt bude zavřený',
      'test-customer-trusted@example.com Kurt bude zavřený',
      'test-customer@example.com Booking confirmed',
    ])
    const walkIn = (await outbox(db, JIH)).find(
      (row) => row.dedupeKey === `booking_confirmed:${orderOf(NOTIFICATION_IDS.walkIn)}`,
    )
    expect(walkIn).toEqual(
      expect.objectContaining({ status: OutboxStatus.skipped, outcome: NotificationOutcome.no_address }),
    )
    expect(await pendingKeys(db, JIH)).toEqual([])
    expect(await pendingKeys(db, SEVER)).toEqual([])
  })

  it('a second seed: the same counts, its rows pending again and the reminders gone', async () => {
    const count = async () => (await outbox(db, JIH)).length + (await outbox(db, SEVER)).length
    const reminderKeys = async () =>
      (await outbox(db, JIH))
        .filter((row) => row.status !== OutboxStatus.skipped && row.dedupeKey.startsWith('booking_reminder:'))
        .map((row) => row.dedupeKey)
    expect(await reminderKeys()).toHaveLength(2)
    const before = await count()
    const startedAt = Date.now()

    await seedAll()

    expect(await count()).toBe(before - 2)
    expect(await reminderKeys()).toEqual([])
    const eva = (await outbox(db, JIH)).find((row) => row.dedupeKey === `booking_confirmed:${EVA_ORDER}`)
    expect(eva).toEqual(expect.objectContaining({ status: OutboxStatus.pending, outcome: null, attempts: 0 }))
    expect(eva?.createdAt.getTime()).toBeGreaterThanOrEqual(startedAt - MINUTE)
    expect(await pendingKeys(db, JIH)).toHaveLength(5)

    const counted = await count()
    await seedAll()
    expect(await count()).toBe(counted)
  }, 300_000)

  it('closes what earlier runs left, and leaves a row someone is checking right now', async () => {
    const now = Date.now()
    const [old, young] = await queueRows(db, JIH, [
      {
        recipientProfileId: PEOPLE_IDS.jihCustomer,
        sendAfter: new Date(now),
        createdAt: new Date(now - 60 * MINUTE),
      },
      { recipientProfileId: PEOPLE_IDS.jihCustomer, sendAfter: new Date(now), createdAt: new Date(now - MINUTE) },
    ])

    await seedNotifications(db)

    expect(await rowState(db, JIH, old)).toEqual(
      expect.objectContaining({ status: OutboxStatus.skipped, outcome: NotificationOutcome.too_late, claimedAt: null }),
    )
    expect(await rowState(db, JIH, young)).toEqual(
      expect.objectContaining({ status: OutboxStatus.pending, outcome: null }),
    )
  })
})
