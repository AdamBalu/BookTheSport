import { INestApplication, INestApplicationContext } from '@nestjs/common'
import { ClsService } from 'nestjs-cls'

import { GroupJoinRule, GroupMembershipSource, GroupValidityKind } from '../../generated/prisma'
import { seedDefaultBookingRules } from '../../prisma/seed/booking.seed'
import { CATALOGUE_IDS, seedCatalogue } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS, seedCentres } from '../../prisma/seed/centres.seed'
import { seedIdentities } from '../../prisma/seed/identities.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { BookingCompleteTask } from '../../src/booking/cron/booking-complete.task'
import { BookingCronModule } from '../../src/booking/cron/booking-cron.module'
import { BookingHoldsExpireTask } from '../../src/booking/cron/booking-holds-expire.task'
import { BookingRemindersTask } from '../../src/booking/cron/booking-reminders.task'
import { addDays, fromLocalDate } from '../../src/catalogue/availability/local-time'
import { CustomerCronModule } from '../../src/customer/cron/customer-cron.module'
import { StudentStatusExpiryTask } from '../../src/customer/cron/student-status-expiry.task'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { createTestTaskContext } from '../create-app'
import { anonymiseTaskOf, monthsBefore } from '../customer-data/retention-fixtures'
import { createCardTestApp, deskProfile, JIH } from '../customer-desk/card-fixtures'
import { ownerBooking } from '../utils/booking.utils'
import { inCentre } from '../utils/centre.utils'
import { FakeMailSender } from '../utils/fake-mail-sender'
import { queueRows, rowState, STUB_CONTENT, workerHarness } from '../utils/notifications.utils'

const SEVER = CENTRE_IDS.sever
const NOW = new Date('2026-11-10T09:00:00.000Z')
const TODAY = '2026-11-10'
const MINUTE = 60_000
const HOUR = 60 * MINUTE
const after = (ms: number) => new Date(NOW.getTime() + ms)
const STUDENT_GROUP = 'd0000000-0000-4000-8000-000000000012'

const setStatus = (db: ExtendedPrismaClient, id: string, status: 'active' | 'prelive') =>
  db.centre.update({ where: { id }, data: { status } })

/**
 * Data migration design §8.5: every job skips a `prelive` centre, so nothing is reminded, expired, completed or anonymised
 * while its staff look at the imported data. Each job has work due, and after the run its rows are unchanged; the same run
 * once the centre is active does the work, so an empty fixture can't pass.
 */
describe('Jobs on a prelive centre', () => {
  describe('BookingCronModule', () => {
    let context: INestApplicationContext
    let db: ExtendedPrismaClient

    const severBooking = (fields: { startsAt: Date; status: 'held' | 'confirmed_unpaid'; holdExpiresAt?: Date }) =>
      inCentre(db, SEVER, (tx) =>
        ownerBooking(tx, {
          centreId: SEVER,
          profileId: PEOPLE_IDS.severCustomer,
          activityId: CATALOGUE_IDS.activities.severTennis,
          resourceId: CATALOGUE_IDS.resources.severCourt1,
          endsAt: new Date(fields.startsAt.getTime() + HOUR),
          currency: 'EUR',
          createdAt: after(-30 * 24 * HOUR),
          ...fields,
        }),
      )
    const statusOf = (bookingId: string) =>
      inCentre(db, SEVER, async (tx) => {
        const row = await tx.booking.findUniqueOrThrow({ where: { id: bookingId }, select: { status: true } })
        return row.status
      })
    const outboxCount = () =>
      inCentre(db, SEVER, (tx) => tx.notificationOutbox.count({ where: { centreId: SEVER, deletedAt: null } }))

    beforeAll(async () => {
      ;({ context, db } = await createTestTaskContext(BookingCronModule))
      await seedCentres(db)
      await seedIdentities(db)
      await seedCatalogue(db)
      await seedDefaultBookingRules(db)
      await inCentre(db, SEVER, (tx) =>
        tx.centreSettings.update({ where: { centreId: SEVER }, data: { checkInMode: 'off' } }),
      )
      await db.centre.update({ where: { id: SEVER }, data: { status: 'prelive' } })
    })

    afterAll(async () => {
      await context.close()
    })

    it('booking-complete leaves an ended booking confirmed', async () => {
      const { bookingId } = await severBooking({ startsAt: after(-2 * HOUR), status: 'confirmed_unpaid' })
      await context.get(BookingCompleteTask).run(NOW)
      expect(await statusOf(bookingId)).toBe('confirmed_unpaid')

      await setStatus(db, SEVER, 'active')
      await context.get(BookingCompleteTask).run(NOW)
      await setStatus(db, SEVER, 'prelive')
      expect(await statusOf(bookingId)).toBe('completed')
    })

    it('holds-expire leaves a stale hold held', async () => {
      const { bookingId } = await severBooking({
        startsAt: after(30 * HOUR),
        status: 'held',
        holdExpiresAt: after(-MINUTE),
      })
      await context.get(BookingHoldsExpireTask).run(NOW)
      expect(await statusOf(bookingId)).toBe('held')

      await setStatus(db, SEVER, 'active')
      await context.get(BookingHoldsExpireTask).run(NOW)
      await setStatus(db, SEVER, 'prelive')
      expect(await statusOf(bookingId)).toBe('expired')
    })

    it('reminders queue nothing for a booking inside the lead', async () => {
      await severBooking({ startsAt: after(3 * HOUR), status: 'confirmed_unpaid' })
      const before = await outboxCount()
      await context.get(BookingRemindersTask).run(NOW)
      expect(await outboxCount()).toBe(before)

      await setStatus(db, SEVER, 'active')
      await context.get(BookingRemindersTask).run(NOW)
      await setStatus(db, SEVER, 'prelive')
      expect(await outboxCount()).toBe(before + 1)
    })
  })

  describe('CustomerCronModule', () => {
    let context: INestApplicationContext
    let db: ExtendedPrismaClient

    beforeAll(async () => {
      ;({ context, db } = await createTestTaskContext(CustomerCronModule))
      await seedCentres(db)
      await seedIdentities(db)
      await inCentre(db, SEVER, async (tx) => {
        await tx.customerGroup.create({
          data: {
            id: STUDENT_GROUP,
            centreId: SEVER,
            name: 'Students',
            sortOrder: 1,
            joinRule: GroupJoinRule.desk_verified,
            validityKind: GroupValidityKind.document,
          },
        })
        await tx.customerGroupMembership.create({
          data: {
            centreId: SEVER,
            groupId: STUDENT_GROUP,
            customerProfileId: PEOPLE_IDS.severCustomer,
            source: GroupMembershipSource.desk_verified,
            validFrom: fromLocalDate(addDays(TODAY, -100)),
            validUntil: fromLocalDate(addDays(TODAY, 14)),
          },
        })
      })
      await db.centre.update({ where: { id: SEVER }, data: { status: 'prelive' } })
    })

    afterAll(async () => {
      await context.close()
    })

    it('student status queues no reminder for a membership ending in 14 days', async () => {
      await context.get(StudentStatusExpiryTask).run(NOW)
      const rows = () => inCentre(db, SEVER, (tx) => tx.notificationOutbox.count({ where: { centreId: SEVER } }))
      expect(await rows()).toBe(0)

      await setStatus(db, SEVER, 'active')
      await context.get(StudentStatusExpiryTask).run(NOW)
      expect(await rows()).toBe(1)
    })
  })

  describe('CustomerAnonymiseTask', () => {
    let app: INestApplication
    let db: ExtendedPrismaClient

    beforeAll(async () => {
      ;({ app, db } = await createCardTestApp())
    })

    afterAll(async () => {
      await app.close()
    })

    it('anonymises nobody, however long inactive, and the audit log stays as it was', async () => {
      const profileId = await inCentre(db, JIH, (tx) =>
        deskProfile(tx, {
          firstName: 'Karel',
          lastName: 'Starý',
          phoneE164: null,
          createdAt: monthsBefore(NOW, 60),
        }),
      )
      await db.centre.update({ where: { id: JIH }, data: { status: 'prelive' } })
      const entries = () =>
        inCentre(db, JIH, (tx) => tx.auditLogEntry.count({ where: { centreId: JIH, entityType: 'CustomerErasure' } }))
      const before = await entries()

      await app.get(ClsService).run(() => anonymiseTaskOf(app).run(NOW))

      const anonymisedAt = async () =>
        (
          await inCentre(db, JIH, (tx) =>
            tx.customerProfile.findUniqueOrThrow({ where: { id: profileId }, select: { anonymisedAt: true } }),
          )
        ).anonymisedAt
      expect(await anonymisedAt()).toBeNull()
      expect(await entries()).toBe(before)

      await setStatus(db, JIH, 'active')
      await app.get(ClsService).run(() => anonymiseTaskOf(app).run(NOW))
      expect(await anonymisedAt()).not.toBeNull()
    })
  })

  describe('NotificationsSendTask', () => {
    let context: INestApplicationContext
    let db: ExtendedPrismaClient
    let sender: FakeMailSender

    afterAll(async () => {
      await context.close()
    })

    it('sends nothing, and a due row stays pending and unclaimed', async () => {
      const harness = await workerHarness()
      ;({ context, db, sender } = harness)
      const [row] = await queueRows(db, SEVER, [
        {
          recipientProfileId: PEOPLE_IDS.severCustomer,
          createdAt: after(-MINUTE),
          sendAfter: after(-MINUTE),
        },
      ])
      await db.centre.update({ where: { id: SEVER }, data: { status: 'prelive' } })

      harness.load.mockResolvedValue(STUB_CONTENT)

      await harness.task.run(NOW)

      expect(sender.attempts).toEqual([])
      expect(await rowState(db, SEVER, row)).toMatchObject({ status: 'pending', attempts: 0, claimedAt: null })

      await setStatus(db, SEVER, 'active')
      await harness.task.run(NOW)
      expect(await rowState(db, SEVER, row)).toMatchObject({ status: 'sent' })
    })
  })
})
