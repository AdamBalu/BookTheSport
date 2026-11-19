import { INestApplicationContext } from '@nestjs/common'
import { randomUUID } from 'node:crypto'

import { ActorKind, CentreKind, CentreStatus, DataAccessKind, TrialStatus } from '../../../generated/prisma'
import { seedAuditLog } from '../../../prisma/seed/audit-log.seed'
import { seedBenefitCards } from '../../../prisma/seed/benefit-cards.seed'
import { seedDefaultNumberSeries } from '../../../prisma/seed/billing.seed'
import { seedBookings } from '../../../prisma/seed/booking.seed'
import { seedCatalogue } from '../../../prisma/seed/catalogue.seed'
import { CENTRE_IDS, seedCentres } from '../../../prisma/seed/centres.seed'
import { seedCheckIn } from '../../../prisma/seed/check-in.seed'
import { seedCredit } from '../../../prisma/seed/credit.seed'
import { seedCustomerData } from '../../../prisma/seed/customer-data.seed'
import { seedCustomers } from '../../../prisma/seed/customers.seed'
import { seedIdentities } from '../../../prisma/seed/identities.seed'
import { seedNotifications } from '../../../prisma/seed/notifications.seed'
import { seedPayments } from '../../../prisma/seed/payments.seed'
import { seedCoveredSportsPricing, seedPricing } from '../../../prisma/seed/pricing.seed'
import { seedProducts } from '../../../prisma/seed/products.seed'
import { seedReception } from '../../../prisma/seed/reception.seed'
import { seedSite } from '../../../prisma/seed/site.seed'
import { seedStudentStatus } from '../../../prisma/seed/student-status.seed'
import { DocumentBytes } from '../../../src/documents/document-bytes.service'
import { CustomLogger, LogRecord } from '../../../src/logging/logger.service'
import { PlatformCronModule } from '../../../src/platform/cron/platform-cron.module'
import { TrialLifecycleTask } from '../../../src/platform/cron/trial-lifecycle.task'
import { readCatalog } from '../../../src/platform/snapshots/catalog'
import { ExtendedPrismaClient } from '../../../src/prisma/prisma.client'
import { createTestTaskContext } from '../../create-app'
import { keycloakAdminFake } from '../../mocks/keycloak-admin.mock'
import { inCentre } from '../../utils/centre.utils'

const DAY_MS = 86_400_000
/** TRIAL_PURGE_GRACE_DAYS in test/config/.env.test. */
const GRACE_DAYS = 3
const SEVER = CENTRE_IDS.sever
const JIH = CENTRE_IDS.jih
/** The web client's URIs of a centre's host under the test base domain (`CENTRE_BASE_DOMAINS`, `PUBLIC_WEB_SCHEME`). */
const webUri = (slug: string) => `http://${slug}.bookthesport.test/*`

const daysFromNow = (days: number): Date => new Date(Date.now() + days * DAY_MS)

interface Trial {
  id: string
  slug: string
  subject: string
  accountId: string
}

/**
 * Trial design §4.2–4.3, §6 S10/S12, §8 "Purge" (PLT-5). Booted like `src/cron/trial-lifecycle.ts`: `PlatformCronModule`,
 * not `AppModule`. The purge runs on `sever` turned into an expired trial after the whole dev seed, so every kind of
 * tenant row (bookings, ledger, billing, products, audit, consents, documents…) is there to be deleted, while `jih`
 * stays a real centre whose rows must not change.
 */
describe('TrialLifecycleTask', () => {
  let context: INestApplicationContext
  let db: ExtendedPrismaClient
  let task: TrialLifecycleTask
  let counter = 0

  beforeAll(async () => {
    ;({ context, db } = await createTestTaskContext(PlatformCronModule, async (owner) => {
      await seedCentres(owner)
      await seedDefaultNumberSeries(owner)
      await seedIdentities(owner)
      await seedSite(owner)
      await seedCatalogue(owner)
      await seedPricing(owner)
      await seedCoveredSportsPricing(owner)
      await seedBookings(owner)
      await seedCustomers(owner)
      await seedReception(owner)
      await seedCheckIn(owner)
      await seedStudentStatus(owner)
      await seedBenefitCards(owner)
      await seedNotifications(owner)
      await seedAuditLog(owner)
      await seedCustomerData(owner)
      await seedPayments(owner)
      await seedCredit(owner)
      await seedProducts(owner)
    }))
    task = context.get(TrialLifecycleTask)
  }, 600_000)

  beforeEach(() => {
    keycloakAdminFake.reset()
  })

  afterAll(async () => {
    await context.close()
  })

  /** Every catalog table's rows of the centre, only the non-empty ones. */
  const rowsOf = async (centreId: string): Promise<Record<string, number>> => {
    const { tables } = await readCatalog(db)
    const counts: Record<string, number> = {}
    for (const { name } of tables) {
      const [row] = await inCentre(db, centreId, (tx) =>
        tx.$queryRawUnsafe<{ n: number }[]>(
          `SELECT count(*)::int AS n FROM "${name}" WHERE centre_id = $1::uuid`,
          centreId,
        ),
      )
      if (row && row.n > 0) counts[name] = row.n
    }
    return counts
  }

  /** A trial account of the centre, mirrored and known to Keycloak, as provisioning leaves it. */
  const trialAccount = async (centreId: string, slug: string): Promise<{ subject: string; accountId: string }> => {
    const subject = randomUUID()
    const email = `${slug}@trial.bookthesport.test`
    const { id } = await db.userAccount.create({
      data: { keycloakSubject: subject, email, trialCentreId: centreId },
      select: { id: true },
    })
    keycloakAdminFake.addUser({ id: subject, email, emailVerified: true })
    return { subject, accountId: id }
  }

  const signup = (centreId: string | null, keycloakSubject: string | null, status: TrialStatus) =>
    db.trialSignup.create({
      data: {
        centreId,
        status,
        clientHash: new Uint8Array(32),
        statusTokenHash: new Uint8Array(32),
        centreName: 'Zkušební centrum',
        language: 'cs',
        slugToken: randomUUID().slice(0, 6),
        keycloakSubject,
      },
      select: { id: true },
    })

  /** A fresh, empty trial centre, as `CentreFactory` would leave it (the rows that matter here). */
  const trial = async (expiresAt: Date, suspended: boolean): Promise<Trial> => {
    counter += 1
    const slug = `trial-life${String(counter)}`
    const { id } = await db.centre.create({
      data: {
        slug,
        name: 'Zkušební centrum',
        currency: 'CZK',
        defaultLanguage: 'cs',
        kind: CentreKind.trial,
        trialExpiresAt: expiresAt,
        ...(suspended ? { status: CentreStatus.suspended, suspendedAt: expiresAt } : {}),
      },
      select: { id: true },
    })
    await inCentre(db, id, (tx) => tx.centreSettings.create({ data: { centreId: id } }))
    return { id, slug, ...(await trialAccount(id, slug)) }
  }

  const statusOf = (id: string) =>
    db.centre.findUnique({ where: { id }, select: { status: true, suspendedAt: true, kind: true } })

  /** Every structured line the task logged, at any level. */
  const spyLogs = () => {
    const logger = context.get(CustomLogger)
    const spies = [jest.spyOn(logger, 'log'), jest.spyOn(logger, 'warn'), jest.spyOn(logger, 'error')]
    return () => spies.flatMap((spy) => spy.mock.calls.map(([record]) => record as LogRecord))
  }

  describe('expire (§4.2)', () => {
    it('suspends a live trial past its expiry, audits it as the system and signs its account out', async () => {
      const expired = await trial(daysFromNow(-0.01), false)
      const live = await trial(daysFromNow(1), false)

      await task.run()

      expect(await statusOf(expired.id)).toEqual({
        status: CentreStatus.suspended,
        suspendedAt: expect.any(Date) as Date,
        kind: CentreKind.trial,
      })
      expect(await statusOf(live.id)).toEqual({
        status: CentreStatus.active,
        suspendedAt: null,
        kind: CentreKind.trial,
      })
      expect(keycloakAdminFake.loggedOutUsers).toEqual([expired.subject])
      expect(keycloakAdminFake.users.has(expired.subject)).toBe(true)
      const entries = await db.auditLogEntry.findMany({
        where: { entityType: 'Centre', entityId: expired.id },
        select: { centreId: true, actorKind: true, actorAccountId: true, oldValues: true, newValues: true },
      })
      expect(entries).toEqual([
        {
          centreId: null,
          actorKind: ActorKind.system,
          actorAccountId: null,
          oldValues: { status: 'active', suspendedAt: null },
          newValues: { status: 'suspended', suspendedAt: expect.any(String) as string },
        },
      ])
    })

    it('purges nothing it has just suspended, even with no grace left: the next run does', async () => {
      const t = await trial(daysFromNow(-GRACE_DAYS - 1), false)
      await task.run()
      expect(await statusOf(t.id)).toMatchObject({ status: CentreStatus.suspended })
      await task.run()
      expect(await statusOf(t.id)).toBeNull()
    })
  })

  describe('purge (§4.3)', () => {
    it('deletes every row of a trial past its grace, its accounts, hosts, files, centre and signup', async () => {
      // sever, fully seeded, becomes a trial that expired four days ago (grace 3) and was suspended then.
      // Past `centre_kind_guard` (a real centre never becomes a trial), as the owner and for this one update only.
      const expiredAt = daysFromNow(-GRACE_DAYS - 1)
      await db.$transaction(async (tx) => {
        await tx.$executeRaw`ALTER TABLE centre DISABLE TRIGGER centre_kind_guard`
        await tx.centre.update({
          where: { id: SEVER },
          data: {
            kind: CentreKind.trial,
            trialExpiresAt: expiredAt,
            status: CentreStatus.suspended,
            suspendedAt: expiredAt,
          },
        })
        await tx.$executeRaw`ALTER TABLE centre ENABLE TRIGGER centre_kind_guard`
      })
      const { subject, accountId } = await trialAccount(SEVER, 'sever')
      const { id: signupId } = await signup(SEVER, subject, TrialStatus.ready)
      const documentId = randomUUID()
      const storageKey = `${SEVER}/${documentId}.png`
      await context.get(DocumentBytes).write(storageKey, Buffer.from('png'))
      await inCentre(db, SEVER, async (tx) => {
        // The two append-only tables, which only the definer function may empty.
        await tx.auditLogEntry.create({
          data: { centreId: SEVER, actorKind: ActorKind.staff, entityType: 'Booking', entityId: randomUUID() },
        })
        await tx.personalDataAccess.create({
          data: { centreId: SEVER, customerProfileId: randomUUID(), kind: DataAccessKind.card_view },
        })
        await tx.document.create({
          data: {
            id: documentId,
            centreId: SEVER,
            kind: 'centre_photo',
            sensitivity: 'public',
            storageKey,
            contentType: 'image/png',
            byteSize: 3,
            sha256: 'a'.repeat(64),
          },
        })
      })
      const severBefore = await rowsOf(SEVER)
      const jihBefore = await rowsOf(JIH)
      const otherAccounts = await db.userAccount.count({ where: { trialCentreId: null } })
      expect(Object.keys(severBefore).length).toBeGreaterThan(30)
      expect(severBefore).toMatchObject({
        audit_log_entry: 1,
        audit_personal_data_access: 1,
        booking: expect.any(Number) as number,
      })
      expect(keycloakAdminFake.isWebRedirect('http://sever.bookthesport.test/')).toBe(true)
      const logs = spyLogs()

      await task.run()

      expect(await rowsOf(SEVER)).toEqual({})
      expect(await rowsOf(JIH)).toEqual(jihBefore)
      expect(await db.centre.findUnique({ where: { id: SEVER } })).toBeNull()
      expect(await db.trialSignup.findUnique({ where: { id: signupId } })).toBeNull()
      expect(await db.userAccount.findUnique({ where: { id: accountId } })).toBeNull()
      // Customers with a real account keep it: only their profile in the trial went.
      expect(await db.userAccount.count({ where: { trialCentreId: null } })).toBe(otherAccounts)
      expect(keycloakAdminFake.calls.map(({ operation }) => operation)).toEqual(
        expect.arrayContaining(['POST /users/:id/logout', 'DELETE /users/:id', 'PUT /clients/:id']),
      )
      expect(keycloakAdminFake.users.has(subject)).toBe(false)
      expect(keycloakAdminFake.clients['client-uuid-web']).toMatchObject({
        redirectUris: [webUri('jih')],
        attributes: { 'post.logout.redirect.uris': webUri('jih') },
      })
      expect(await context.get(DocumentBytes).exists(storageKey)).toBe(false)
      expect(
        await db.auditLogEntry.findMany({
          where: { entityType: 'Centre', entityId: SEVER },
          select: { centreId: true, actorKind: true, actorAccountId: true, oldValues: true, newValues: true },
        }),
      ).toEqual([
        {
          centreId: null,
          actorKind: ActorKind.system,
          actorAccountId: null,
          oldValues: { slug: 'sever', kind: 'trial' },
          newValues: null,
        },
      ])
      expect(logs()).toEqual(
        expect.arrayContaining([{ message: 'Trial purged', code: 'TRIAL_PURGED', centreId: SEVER }]),
      )
      expect(JSON.stringify(logs())).not.toContain('Zkušební')
    })

    it('raises for a standard centre and deletes nothing (S10)', async () => {
      const before = await rowsOf(JIH)
      await expect(task.purge(JIH)).rejects.toThrow('The centre is not a deletable trial.')
      expect(await rowsOf(JIH)).toEqual(before)
      expect(await statusOf(JIH)).toEqual({ status: CentreStatus.active, suspendedAt: null, kind: CentreKind.standard })
      expect(keycloakAdminFake.calls).toEqual([])
    })

    it('leaves a suspended trial inside its grace untouched', async () => {
      const t = await trial(daysFromNow(-GRACE_DAYS + 1), true)
      await task.run()
      expect(await statusOf(t.id)).toMatchObject({ status: CentreStatus.suspended })
      expect(await rowsOf(t.id)).toEqual({ centre_settings: 1 })
      expect(keycloakAdminFake.users.has(t.subject)).toBe(true)
      await expect(task.purge(t.id)).rejects.toThrow('The centre is not a deletable trial.')
    })

    it('purges a failed signup at once, with or without its centre', async () => {
      const live = await trial(daysFromNow(14), false)
      const failed = await signup(live.id, live.subject, TrialStatus.failed)
      const orphanSubject = randomUUID()
      keycloakAdminFake.addUser({ id: orphanSubject, email: 'orphan@trial.bookthesport.test', emailVerified: true })
      const orphan = await signup(null, orphanSubject, TrialStatus.failed)
      const noUser = await signup(null, null, TrialStatus.failed)

      await task.run()

      expect(await statusOf(live.id)).toBeNull()
      expect(await rowsOf(live.id)).toEqual({})
      const left = await db.trialSignup.findMany({ where: { id: { in: [failed.id, orphan.id, noUser.id] } } })
      expect(left).toEqual([])
      expect([live.subject, orphanSubject].map((id) => keycloakAdminFake.users.has(id))).toEqual([false, false])
    })

    it('deletes the account of a failed signup that never recorded its subject, found by its trial username', async () => {
      const token = randomUUID().slice(0, 6)
      const left = keycloakAdminFake.addUser({ email: `${token}@trial.bookthesport.test`, emailVerified: true })
      const stranger = keycloakAdminFake.addUser({ email: `x${token}@trial.bookthesport.test`, emailVerified: true })
      const { id } = await db.trialSignup.create({
        data: {
          status: TrialStatus.failed,
          clientHash: new Uint8Array(32),
          statusTokenHash: new Uint8Array(32),
          centreName: 'Zkušební centrum',
          language: 'cs',
          slugToken: token,
        },
        select: { id: true },
      })

      await task.run()

      expect(await db.trialSignup.findUnique({ where: { id } })).toBeNull()
      expect(keycloakAdminFake.users.has(left.id)).toBe(false)
      expect(keycloakAdminFake.users.has(stranger.id)).toBe(true)
    })

    it('marks the trial as being purged before its accounts go, so it can no longer be reactivated (review LOW 3)', async () => {
      const t = await trial(daysFromNow(-GRACE_DAYS - 1), true)
      const seen: (Date | null | undefined)[] = []
      keycloakAdminFake.beforeCall = async (operation) => {
        if (operation !== 'POST /users/:id/logout') return
        const centre = await db.centre.findUnique({ where: { id: t.id }, select: { deletedAt: true } })
        seen.push(centre?.deletedAt)
      }

      await task.run()

      expect(seen).toEqual([expect.any(Date)])
      expect(await statusOf(t.id)).toBeNull()
    })

    it('a Keycloak failure fails that trial and the run, deletes nothing, and the next run finishes it', async () => {
      const t = await trial(daysFromNow(-GRACE_DAYS - 1), true)
      keycloakAdminFake.failUserDelete = true

      await expect(task.run()).rejects.toThrow('1 trial(s) could not be expired or purged.')
      expect(await statusOf(t.id)).toMatchObject({ status: CentreStatus.suspended })
      expect(await rowsOf(t.id)).toEqual({ centre_settings: 1 })

      keycloakAdminFake.failUserDelete = false
      await task.run()
      expect(await statusOf(t.id)).toBeNull()
      expect(keycloakAdminFake.users.has(t.subject)).toBe(false)
    })
  })
})
