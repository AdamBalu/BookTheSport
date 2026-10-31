import { INestApplication } from '@nestjs/common'
import { ClsService } from 'nestjs-cls'
import request from 'supertest'

import { BookingStatus, ConsentKind, OutboxStatus } from '../../generated/prisma'
import { seedAuditLog } from '../../prisma/seed/audit-log.seed'
import { seedBenefitCards } from '../../prisma/seed/benefit-cards.seed'
import { seedBookings } from '../../prisma/seed/booking.seed'
import { seedCatalogue } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS, seedCentres } from '../../prisma/seed/centres.seed'
import { seedCheckIn } from '../../prisma/seed/check-in.seed'
import { seedCustomerData } from '../../prisma/seed/customer-data.seed'
import { seedCustomers } from '../../prisma/seed/customers.seed'
import { seedIdentities, TEST_IDENTITIES } from '../../prisma/seed/identities.seed'
import { seedNotifications } from '../../prisma/seed/notifications.seed'
import { CUSTOMER_DATA_IDS, PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { seedCoveredSportsPricing, seedPricing } from '../../prisma/seed/pricing.seed'
import { seedReception } from '../../prisma/seed/reception.seed'
import { seedSite } from '../../prisma/seed/site.seed'
import { seedStudentStatus } from '../../prisma/seed/student-status.seed'
import { AUDIT_LOG_TAG } from '../../src/audit/log/audit-log.controller'
import { ANONYMISED_NAME, CUSTOMER_DATA_TAG, RETENTION_PATH } from '../../src/customer-data/config'
import { ProfileErasureService } from '../../src/customer-data/erasure/profile-erasure.service'
import { inactivityCutoff, nextInactiveProfiles } from '../../src/customer-data/retention/inactivity'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { createTestApp } from '../create-app'
import { ownerDb } from '../test-db'
import { getAuthHeader } from '../utils/auth.utils'
import { centreUrl, inCentre, OwnerTx } from '../utils/centre.utils'
import { anonymiseTaskOf } from './retention-fixtures'

const JIH = CENTRE_IDS.jih
const I = CUSTOMER_DATA_IDS
const ERIKA = PEOPLE_IDS.jihErase
const ERIKA_SUBJECT = TEST_IDENTITIES['test-customer-erase'].subject
const SHORTEST_PERIOD = 12
const DEFAULT_PERIOD = 36
const TIMEZONE = 'Europe/Prague'
const MAX_REMINDER_LEAD_MS = 168 * 3_600_000
/** Before any calendar month the benefit report calls "last month". */
const LAST_MONTH_REACH_MS = 62 * 86_400_000

/**
 * Customer-data-gdpr design §9 on a whole seed, and what a run by hand does to it (plan P2 and the dev loop's exclusion).
 * A creation is activity, so nothing seeded can be old enough except the people backdated on purpose: at the default
 * period the job takes Karel Starý only, at the shortest Marie Stálá too, and a rerun of the seed restores them.
 */
describe('CustomerAnonymiseTask on a freshly seeded database', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient

  const onJih = <T>(fn: (tx: OwnerTx) => Promise<T>) => inCentre(db, JIH, fn)
  const liveProfiles = async () => {
    let total = 0
    for (const centreId of Object.values(CENTRE_IDS))
      total += await inCentre(db, centreId, (tx) =>
        tx.customerProfile.count({ where: { centreId, anonymisedAt: null } }),
      )
    return total
  }
  const inactiveAt = async (months: number) => {
    const cutoff = inactivityCutoff(TIMEZONE, months, new Date())
    const ids: string[] = []
    for (const centreId of Object.values(CENTRE_IDS))
      ids.push(...(await inCentre(db, centreId, (tx) => nextInactiveProfiles(tx, centreId, cutoff, null, 100))))
    return ids.sort()
  }
  const setPeriod = (anonymiseAfterMonths: number) => db.centreSettings.updateMany({ data: { anonymiseAfterMonths } })
  const runTask = () => {
    const task = anonymiseTaskOf(app)
    return app.get(ClsService).run(() => task.run())
  }
  const profile = (id: string) =>
    onJih((tx) =>
      tx.customerProfile.findUniqueOrThrow({
        where: { id },
        select: {
          anonymisedAt: true,
          deletedAt: true,
          emailNormalized: true,
          phoneE164: true,
          phoneRaw: true,
          reminderEmails: true,
          customerNumber: true,
          userAccountId: true,
          people: { select: { firstName: true, lastName: true } },
        },
      }),
    )
  const seedAll = async () => {
    await seedCentres(db)
    await seedIdentities(db)
    await seedSite(db, null)
    await seedCatalogue(db)
    await seedPricing(db)
    await seedCoveredSportsPricing(db)
    await seedBookings(db)
    await seedCustomers(db)
    await seedReception(db)
    await seedCheckIn(db)
    await seedStudentStatus(db)
    await seedBenefitCards(db)
    await seedNotifications(db)
    await seedAuditLog(db)
    await seedCustomerData(db)
  }
  const liveAndGone = (table: 'customer_note' | 'booking_watch') =>
    onJih((tx) =>
      tx.$queryRawUnsafe<[{ live: number; gone: number }]>(
        `SELECT count(*) FILTER (WHERE deleted_at IS NULL)::int AS live,
                count(*) FILTER (WHERE deleted_at IS NOT NULL)::int AS gone
         FROM ${table} WHERE customer_profile_id = '${ERIKA}'::uuid`,
      ),
    )
  /** Every table this seed writes, centre by centre; the soft-deleted rows are counted too. */
  const counts = async () => {
    const result: Record<string, number> = { accounts: await db.userAccount.count() }
    for (const [slug, centreId] of Object.entries(CENTRE_IDS)) {
      const where = { centreId }
      const row = await inCentre(db, centreId, async (tx) => {
        const [raw] = await tx.$queryRaw<[{ notes: number; watches: number; attendance: number }]>`
          SELECT (SELECT count(*)::int FROM customer_note WHERE centre_id = ${centreId}::uuid) AS notes,
                 (SELECT count(*)::int FROM booking_watch WHERE centre_id = ${centreId}::uuid) AS watches,
                 (SELECT count(*)::int FROM checkin_attendance WHERE centre_id = ${centreId}::uuid) AS attendance`
        return {
          ...raw,
          profiles: await tx.customerProfile.count({ where }),
          people: await tx.person.count({ where }),
          consents: await tx.consentRecord.count({ where }),
          memberships: await tx.customerGroupMembership.count({ where }),
          bookings: await tx.booking.count({ where }),
          orders: await tx.order.count({ where }),
          lines: await tx.orderLine.count({ where }),
          parts: await tx.orderDuePart.count({ where }),
          events: await tx.bookingEvent.count({ where }),
          participants: await tx.bookingParticipant.count({ where }),
          uses: await tx.benefitCardUse.count({ where }),
          outbox: await tx.notificationOutbox.count({ where }),
          audit: await tx.auditLogEntry.count({ where }),
        }
      })
      for (const [table, value] of Object.entries(row)) result[`${slug}.${table}`] = value
    }
    return result
  }

  beforeAll(async () => {
    app = await createTestApp()
    db = ownerDb(app)
    await seedAll()
  }, 300_000)

  afterAll(async () => {
    await app.close()
  })

  describe('the seeded people (design §9)', () => {
    it('Erika has her whole story at jih', async () => {
      const seen = await onJih(async (tx) => ({
        bookings: await tx.booking.findMany({
          where: { bookerProfileId: ERIKA },
          select: { status: true, updatedBy: true },
          orderBy: { id: 'asc' },
        }),
        memberships: await tx.customerGroupMembership.count({ where: { customerProfileId: ERIKA } }),
        marketing: await tx.consentRecord.findFirst({
          where: { customerProfileId: ERIKA, kind: ConsentKind.marketing },
          orderBy: [{ givenAt: 'desc' }, { id: 'desc' }],
          select: { granted: true },
        }),
        duplicate: await tx.customerProfile.findUniqueOrThrow({
          where: { id: I.erikaDuplicate },
          select: { mergedIntoId: true, _count: { select: { people: true, consents: true } } },
        }),
        uses: await tx.benefitCardUse.count({ where: { bookingId: I.erikaCheckedIn } }),
        attendance: await tx.attendance.count({ where: { bookingId: I.erikaCheckedIn } }),
        account: await tx.customerProfile.findUniqueOrThrow({
          where: { id: ERIKA },
          select: { userAccount: { select: { id: true, keycloakSubject: true } } },
        }),
      }))
      expect(seen.bookings.map((b) => b.status)).toEqual([
        BookingStatus.checked_in,
        BookingStatus.completed,
        BookingStatus.no_show,
        BookingStatus.confirmed_unpaid,
      ])
      expect(seen.account.userAccount?.keycloakSubject).toBe(ERIKA_SUBJECT)
      expect(seen.bookings[1]?.updatedBy).toBe(seen.account.userAccount?.id)
      expect(seen).toMatchObject({
        memberships: 1,
        marketing: { granted: true },
        duplicate: { mergedIntoId: ERIKA, _count: { people: 1, consents: 1 } },
        uses: 1,
        attendance: 1,
      })
      expect(await liveAndGone('customer_note')).toEqual([{ live: 1, gone: 1 }])
      expect(await liveAndGone('booking_watch')).toEqual([{ live: 1, gone: 1 }])
    })

    it('Erika has one upcoming booking at sever, and deleting jih answers with her blockers', async () => {
      const sever = await inCentre(db, CENTRE_IDS.sever, (tx) =>
        tx.booking.findMany({ where: { bookerProfileId: PEOPLE_IDS.severErase }, select: { status: true } }),
      )
      expect(sever).toEqual([{ status: BookingStatus.confirmed_unpaid }])
      const preview = await onJih((tx) =>
        app.get(ProfileErasureService, { strict: false }).preview(tx, ERIKA, new Date()),
      )
      expect(preview).toMatchObject({
        upcomingBookings: 1,
        blockers: ['upcoming_booking', 'debt'],
        mergedProfiles: 1,
        hasLogin: true,
      })
      expect(preview.debtMinor).toBeGreaterThan(0)
    })

    it('Karel has no blockers, and Marie has marketing off', async () => {
      const preview = await onJih((tx) =>
        app.get(ProfileErasureService, { strict: false }).preview(tx, I.karelStary, new Date()),
      )
      expect(preview).toMatchObject({ upcomingBookings: 0, debtMinor: 0, blockers: [], hasLogin: false })
      const marketing = await onJih((tx) =>
        tx.consentRecord.findMany({
          where: { customerProfileId: I.marieStala, kind: ConsentKind.marketing },
          select: { granted: true },
        }),
      )
      expect(marketing).toEqual([{ granted: false }])
    })

    it('the anonymised profile has 9 past bookings and the fixed label', async () => {
      const seen = await profile(I.anonymised)
      expect(seen).toMatchObject({ emailNormalized: null, phoneE164: null, userAccountId: null })
      expect(seen.anonymisedAt).toEqual(expect.any(Date))
      expect(seen.people).toEqual([ANONYMISED_NAME.cs])
      const bookings = await onJih((tx) =>
        tx.booking.count({ where: { bookerProfileId: I.anonymised, endsAt: { lt: new Date() } } }),
      )
      expect(bookings).toBe(9)
    })

    it('stays calm: nothing of this seed is due to be sent, and no booking of it nears a reminder', async () => {
      const rows = await onJih((tx) =>
        tx.notificationOutbox.findMany({
          where: { recipientProfileId: ERIKA },
          select: { status: true, sendAfter: true },
          orderBy: { sendAfter: 'asc' },
        }),
      )
      expect(rows.map((row) => row.status)).toEqual([OutboxStatus.sent, OutboxStatus.pending])
      expect(rows[1]?.sendAfter.getTime()).toBeGreaterThan(Date.now())
      const soon = await onJih((tx) =>
        tx.booking.count({
          where: {
            bookerProfileId: ERIKA,
            startsAt: { gt: new Date(), lte: new Date(Date.now() + MAX_REMINDER_LEAD_MS) },
          },
        }),
      )
      expect(soon).toBe(0)
    })

    it('adds nothing to the audit log, and nothing to the benefit report of last month', async () => {
      const auditLog = async () =>
        (
          await request(app.getHttpServer())
            .get(centreUrl('jih', `/${AUDIT_LOG_TAG}`))
            .set(getAuthHeader('test-centre-admin'))
            .expect(200)
        ).body.total as number
      const uses = await onJih((tx) =>
        tx.benefitCardUse.count({
          where: {
            booking: { bookerProfileId: ERIKA, startsAt: { gte: new Date(Date.now() - LAST_MONTH_REACH_MS) } },
          },
        }),
      )
      expect(uses).toBe(0)
      const before = await auditLog()
      await seedCustomerData(db)
      expect(await auditLog()).toBe(before)
    })

    it('a second full run gives identical counts', async () => {
      const before = await counts()
      await seedAll()
      expect(await counts()).toEqual(before)
    }, 300_000)
  })

  describe('the retention job', () => {
    it('selects Karel at the default period, and Marie too at the shortest', async () => {
      expect(await inactiveAt(DEFAULT_PERIOD)).toEqual([I.karelStary])
      expect(await inactiveAt(SHORTEST_PERIOD)).toEqual([I.karelStary, I.marieStala])
    })

    it('reports Karel as the next run', async () => {
      const { body } = await request(app.getHttpServer())
        .get(centreUrl('jih', `/${CUSTOMER_DATA_TAG}/${RETENTION_PATH}`))
        .set(getAuthHeader('test-centre-admin'))
        .expect(200)
      expect(body).toEqual({ anonymiseAfterMonths: DEFAULT_PERIOD, nextRunCount: 1 })
    })

    it('a run at the default period takes Karel only, and a rerun of the seed restores him', async () => {
      const before = await liveProfiles()
      const seeded = await profile(I.karelStary)
      await runTask()
      expect(await liveProfiles()).toBe(before - 1)
      expect((await profile(I.karelStary)).people).toEqual([ANONYMISED_NAME.cs])
      expect((await profile(I.marieStala)).anonymisedAt).toBeNull()
      expect((await profile(I.pavelPrihlaseny)).anonymisedAt).toBeNull()

      await seedCustomerData(db)
      expect(await liveProfiles()).toBe(before)
      expect(await profile(I.karelStary)).toEqual({
        ...seeded,
        customerNumber: expect.not.stringContaining('anon-'),
      })
    })

    it('a run at the shortest period takes Marie too, never Pavel, whose sign-in counts', async () => {
      const before = await liveProfiles()
      await setPeriod(SHORTEST_PERIOD)
      await runTask()
      expect(await liveProfiles()).toBe(before - 2)
      expect((await profile(I.marieStala)).anonymisedAt).toEqual(expect.any(Date))
      expect((await profile(I.pavelPrihlaseny)).anonymisedAt).toBeNull()
      await setPeriod(DEFAULT_PERIOD)
      await seedCustomerData(db)
      expect(await liveProfiles()).toBe(before)
    })
  })

  describe('a rerun un-erases Erika (design §9)', () => {
    it('brings back her profile, her login row and everything the erasure deleted', async () => {
      const seeded = await profile(ERIKA)
      const { id: accountId } = await db.userAccount.findUniqueOrThrow({ where: { keycloakSubject: ERIKA_SUBJECT } })
      const before = await counts()

      const erased = await onJih((tx) =>
        app.get(ProfileErasureService, { strict: false }).erase(tx, ERIKA, { kind: 'everywhere' }, new Date()),
      )
      expect(erased?.profileIds).toEqual([ERIKA, I.erikaDuplicate])
      expect((await profile(ERIKA)).people).toEqual([ANONYMISED_NAME.cs])
      await db.userAccount.update({
        where: { id: accountId },
        data: { erasureRequestedAt: new Date(), erasedAt: new Date(), email: `erased-${accountId}@erased.invalid` },
      })

      await seedAll()
      expect(await profile(ERIKA)).toEqual({ ...seeded, customerNumber: expect.not.stringContaining('anon-') })
      expect(await profile(I.erikaDuplicate)).toMatchObject({ anonymisedAt: null, deletedAt: null })
      // Her two `CustomerErasure` entries stay: the log keeps what happened.
      expect(await counts()).toEqual({ ...before, 'jih.audit': (before['jih.audit'] ?? 0) + 2 })
      expect(await db.userAccount.findUniqueOrThrow({ where: { keycloakSubject: ERIKA_SUBJECT } })).toMatchObject({
        id: accountId,
        email: TEST_IDENTITIES['test-customer-erase'].email,
        erasureRequestedAt: null,
        erasedAt: null,
      })
      expect(await liveAndGone('customer_note')).toEqual([{ live: 1, gone: 1 }])
    }, 300_000)
  })
})
