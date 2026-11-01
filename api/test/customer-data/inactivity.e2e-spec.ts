import { INestApplication } from '@nestjs/common'
import { ClsService } from 'nestjs-cls'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import request from 'supertest'

import { CentreStatus, DocumentSensitivity } from '../../generated/prisma'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { subtractMonths } from '../../src/catalogue/availability/local-time'
import { ME_TAG } from '../../src/customer/config'
import { CustomerAnonymiseTask } from '../../src/customer-data/cron/customer-anonymise.task'
import { CustomerDataCronModule } from '../../src/customer-data/cron/customer-data-cron.module'
import { ProfileErasureService } from '../../src/customer-data/erasure/profile-erasure.service'
import { countInactiveProfiles, inactivityCutoff } from '../../src/customer-data/retention/inactivity'
import { DocumentStore } from '../../src/documents/store/document-store'
import { CustomLogger } from '../../src/logging/logger.service'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { creditBalance } from '../../src/sales/ledger/balances'
import { TenantDb } from '../../src/tenancy/tenant-db.service'
import { createTestTaskContext } from '../create-app'
import { cardBooking, createCardTestApp, deskProfile } from '../customer-desk/card-fixtures'
import { keycloakAdminFake } from '../mocks/keycloak-admin.mock'
import { plantCredit } from '../sales/credit-fixtures'
import { getAuthHeader } from '../utils/auth.utils'
import { centreUrl, inCentre, OwnerTx } from '../utils/centre.utils'
import { freezeDate } from '../utils/clock.utils'
import { JIH, SEVER } from './erasure-fixtures'
import { anonymiseTaskOf, monthsBefore } from './retention-fixtures'

/** Tuesday 10 November 2026, 10:00 at jih: 36 months back is 10 November 2023, 00:00 there, 23:00 UTC the day before. */
const NOW = '2026-11-10T09:00:00.000Z'
const now = new Date(NOW)
const CUTOFF = new Date('2023-11-09T23:00:00.000Z')
const DAY_MS = 24 * 3_600_000
const monthsAgo = (months: number): Date => monthsBefore(now, months)
const OLD = monthsAgo(60)

/**
 * GDPR-2, XC-17 (customer-data design §2.6, §5.4, §5.6, §11 T5, §13.13): what counts as activity around the boundary, the
 * merged duplicate, the job's idempotence, batches, suspended and failing centres, the document sweep.
 */
describe('Inactivity and CustomerAnonymiseTask', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let task: CustomerAnonymiseTask

  const onJih = <T>(fn: (tx: OwnerTx) => Promise<T>) => inCentre(db, JIH, fn)
  const runJob = (at: Date = now) => app.get(ClsService).run(() => task.run(at))
  const erasure = () => app.get(ProfileErasureService, { strict: false })
  const logger = () => app.get(CustomLogger, { strict: false })

  const oldProfile = (createdAt: Date = OLD) =>
    onJih((tx) => deskProfile(tx, { firstName: 'Karel', lastName: 'Starý', phoneE164: null, createdAt }))
  const severProfile = () =>
    inCentre(db, SEVER, async (tx) => {
      const { id } = await tx.customerProfile.create({
        data: { centreId: SEVER, language: 'en', createdAt: OLD },
        select: { id: true },
      })
      await tx.person.create({
        data: { centreId: SEVER, customerProfileId: id, firstName: 'Old', lastName: 'Customer' },
      })
      return id
    })
  /** The fixtures have one court: a booking takes its own day, `before` the instant asked for, unless `exactly`. */
  let slot = 0
  const bookingEndingAt = (
    profileId: string,
    endsAt: Date,
    status: 'completed' | 'cancelled' | 'expired',
    { exactly = false } = {},
  ) => {
    slot += 1
    const end = exactly ? endsAt : new Date(endsAt.getTime() - slot * DAY_MS)
    return onJih((tx) => cardBooking(tx, { profileId, startsAt: new Date(end.getTime() - 3_600_000), status }))
  }
  const anonymisedAtOf = async (profileId: string, centreId: string = JIH) =>
    (
      await inCentre(db, centreId, (tx) =>
        tx.customerProfile.findUniqueOrThrow({ where: { id: profileId }, select: { anonymisedAt: true } }),
      )
    ).anonymisedAt
  const expectAnonymisedByJob = async (profileId: string) => {
    expect(await anonymisedAtOf(profileId)).toEqual(now)
  }
  const expectKept = async (profileId: string) => {
    expect(await anonymisedAtOf(profileId)).toBeNull()
  }
  const entriesOf = (profileId: string) =>
    onJih((tx) =>
      tx.auditLogEntry.findMany({
        where: { entityType: 'CustomerErasure', entityId: profileId },
        select: { actorKind: true, actorAccountId: true, newValues: true },
      }),
    )
  const attend = (profileId: string, checkedInAt: Date) =>
    onJih(async (tx) => {
      const person = await tx.person.findFirstOrThrow({ where: { customerProfileId: profileId, relation: 'self' } })
      await tx.attendance.create({
        data: { centreId: JIH, personId: person.id, day: checkedInAt, checkedInAt, method: 'desk_manual' },
      })
    })
  /** A desk duplicate merged into `survivorId` as a merge leaves it: its own self person stays with it. */
  const mergedDuplicate = (survivorId: string, createdAt: Date = OLD) =>
    onJih(async (tx) => {
      const id = await deskProfile(tx, { firstName: 'Karel', lastName: 'Dvojník', phoneE164: null, createdAt })
      await tx.customerProfile.update({ where: { id }, data: { mergedIntoId: survivorId, mergedAt: createdAt } })
      return id
    })

  beforeAll(async () => {
    ;({ app, db } = await createCardTestApp())
    freezeDate(NOW)
    task = anonymiseTaskOf(app)
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  afterAll(async () => {
    await app.close()
  })

  describe('the cutoff (§13.13)', () => {
    it.each([
      ['2026-05-31', 3, '2026-02-28'],
      ['2028-05-31', 3, '2028-02-29'],
      ['2026-03-31', 1, '2026-02-28'],
      ['2026-12-31', 6, '2026-06-30'],
      ['2026-11-10', 36, '2023-11-10'],
      ['2026-01-15', 13, '2024-12-15'],
      ['2028-02-29', 12, '2027-02-28'],
    ])('%s minus %i months is %s', (date, months, expected) => {
      expect(subtractMonths(date, months)).toBe(expected)
    })

    it.each([
      ['winter, one hour east of UTC', '2026-01-15T12:00:00.000Z', 36, '2023-01-14T23:00:00.000Z'],
      ['summer, two hours east', '2026-07-15T12:00:00.000Z', 36, '2023-07-14T22:00:00.000Z'],
      ['the spring change: that midnight is still winter', '2026-03-26T12:00:00.000Z', 36, '2023-03-25T23:00:00.000Z'],
      ['the autumn change: that midnight is still summer', '2026-10-29T12:00:00.000Z', 36, '2023-10-28T22:00:00.000Z'],
      ['past midnight there, still yesterday in UTC', '2026-10-31T23:30:00.000Z', 36, '2023-10-31T23:00:00.000Z'],
      ['a clamped month end', '2026-05-31T12:00:00.000Z', 3, '2026-02-27T23:00:00.000Z'],
    ])('at the centre: %s', (_case, at, months, expected) => {
      expect(inactivityCutoff('Europe/Prague', months, new Date(at)).toISOString()).toBe(expected)
    })
  })

  describe('what counts as activity (§2.6)', () => {
    it('a booking 37 months back goes and one 35 months back stays; the boundary itself is kept', async () => {
      const old = await oldProfile()
      const recent = await oldProfile()
      const atCutoff = await oldProfile()
      const justBefore = await oldProfile()
      await bookingEndingAt(old, monthsAgo(37), 'completed')
      await bookingEndingAt(recent, monthsAgo(35), 'completed')
      await bookingEndingAt(atCutoff, CUTOFF, 'completed', { exactly: true })
      await bookingEndingAt(justBefore, new Date(CUTOFF.getTime() - 3_600_000 - 1), 'completed', { exactly: true })
      await runJob()
      await expectAnonymisedByJob(old)
      await expectAnonymisedByJob(justBefore)
      await expectKept(recent)
      await expectKept(atCutoff)
    })

    it('a profile created inside the period stays; the boundary is the start of the centre-local day', async () => {
      const young = await oldProfile(monthsAgo(35))
      const atCutoff = await oldProfile(CUTOFF)
      const justBefore = await oldProfile(new Date(CUTOFF.getTime() - 1))
      await runJob()
      await expectKept(young)
      await expectKept(atCutoff)
      await expectAnonymisedByJob(justBefore)
    })

    it('a future booking keeps a profile, an expired hold does not, a cancelled booking does', async () => {
      const future = await oldProfile()
      const expired = await oldProfile()
      const cancelled = await oldProfile()
      await bookingEndingAt(future, new Date(now.getTime() + 400 * DAY_MS), 'completed')
      await bookingEndingAt(expired, now, 'expired')
      await bookingEndingAt(cancelled, now, 'cancelled')
      await runJob()
      await expectKept(future)
      await expectAnonymisedByJob(expired)
      await expectKept(cancelled)
    })

    it('a check-in inside the period keeps a profile; an older one does not', async () => {
      const recent = await oldProfile()
      const old = await oldProfile()
      await attend(recent, monthsAgo(2))
      await attend(old, monthsAgo(40))
      await runJob()
      await expectKept(recent)
      await expectAnonymisedByJob(old)
    })

    it('lastActivityAt counts, as a source system imported it', async () => {
      const recent = await oldProfile()
      const old = await oldProfile()
      await onJih(async (tx) => {
        await tx.customerProfile.update({ where: { id: recent }, data: { lastActivityAt: monthsAgo(35) } })
        await tx.customerProfile.update({ where: { id: old }, data: { lastActivityAt: monthsAgo(37) } })
      })
      await runJob()
      await expectKept(recent)
      await expectAnonymisedByJob(old)
    })

    it('with a shorter period, the same profile goes', async () => {
      const profileId = await oldProfile()
      await bookingEndingAt(profileId, monthsAgo(14), 'completed')
      await runJob()
      await expectKept(profileId)
      const setPeriod = (anonymiseAfterMonths: number) =>
        onJih((tx) => tx.centreSettings.update({ where: { centreId: JIH }, data: { anonymiseAfterMonths } }))
      await setPeriod(12)
      try {
        await runJob()
      } finally {
        await setPeriod(36)
      }
      await expectAnonymisedByJob(profileId)
    })
  })

  describe('a sign-in (§5.6)', () => {
    const me = (slug: string) =>
      request(app.getHttpServer())
        .get(centreUrl(slug, `/${ME_TAG}`))
        .set(getAuthHeader('test-customer'))
    const stateOf = (profileId: string, centreId: string) =>
      inCentre(db, centreId, (tx) =>
        tx.customerProfile.findUniqueOrThrow({
          where: { id: profileId },
          select: { lastActivityAt: true, updatedAt: true },
        }),
      )

    afterEach(() => {
      freezeDate(NOW)
    })

    it('counts at this centre only, once per centre-local day, and keeps the profile', async () => {
      const jih = PEOPLE_IDS.jihCustomer
      const sever = PEOPLE_IDS.severCustomer
      for (const [id, centreId] of [
        [jih, JIH],
        [sever, SEVER],
      ] as const)
        await inCentre(db, centreId, (tx) =>
          tx.customerProfile.update({ where: { id }, data: { createdAt: OLD, lastActivityAt: null } }),
        )
      await me('jih').expect(200)
      const first = await stateOf(jih, JIH)
      expect(first.lastActivityAt).toEqual(now)
      expect((await stateOf(sever, SEVER)).lastActivityAt).toBeNull()

      // 23:59 at jih, the same local day: no write at all.
      freezeDate('2026-11-10T22:59:00.000Z')
      await me('jih').expect(200)
      expect(await stateOf(jih, JIH)).toEqual(first)

      // 00:01 there, the next local day, while UTC still says the 10th.
      freezeDate('2026-11-10T23:01:00.000Z')
      await me('jih').expect(200)
      expect((await stateOf(jih, JIH)).lastActivityAt).toEqual(new Date('2026-11-10T23:01:00.000Z'))

      freezeDate(NOW)
      await runJob()
      await expectKept(jih)
      // Signing in at jih says nothing about sever: that profile alone goes (§2.4).
      expect(await anonymisedAtOf(sever, SEVER)).toEqual(now)
    })

    it('with no profile here writes nothing', async () => {
      await request(app.getHttpServer())
        .get(centreUrl('jih', `/${ME_TAG}`))
        .set(getAuthHeader('test-platform-admin'))
        .expect(200)
      const touched = await onJih((tx) =>
        tx.customerProfile.count({
          where: { centreId: JIH, lastActivityAt: { not: null }, id: { not: PEOPLE_IDS.jihCustomer } },
        }),
      )
      expect(touched).toBe(0)
    })
  })

  describe('a merged duplicate (§2.3)', () => {
    it('is never selected alone', async () => {
      const survivor = await oldProfile(monthsAgo(2))
      const duplicate = await mergedDuplicate(survivor)
      await runJob()
      await expectKept(survivor)
      await expectKept(duplicate)
    })

    it('goes with its survivor, with an entry of its own', async () => {
      const survivor = await oldProfile()
      const duplicate = await mergedDuplicate(survivor)
      await runJob()
      await expectAnonymisedByJob(survivor)
      await expectAnonymisedByJob(duplicate)
      expect(await entriesOf(duplicate)).toEqual([
        { actorKind: 'system', actorAccountId: null, newValues: { trigger: 'inactivity', survivorId: survivor } },
      ])
    })

    it.each([
      ['it was created inside the period', (id: string) => mergedDuplicate(id, monthsAgo(2))],
      [
        'it signed in inside the period',
        async (id: string) => {
          const duplicate = await mergedDuplicate(id)
          await onJih((tx) =>
            tx.customerProfile.update({ where: { id: duplicate }, data: { lastActivityAt: monthsAgo(2) } }),
          )
          return duplicate
        },
      ],
      [
        'its own person checked in inside the period',
        async (id: string) => {
          const duplicate = await mergedDuplicate(id)
          await attend(duplicate, monthsAgo(2))
          return duplicate
        },
      ],
    ])('keeps its survivor when %s', async (_case, arrange) => {
      const survivor = await oldProfile()
      const duplicate = await arrange(survivor)
      await runJob()
      await expectKept(survivor)
      await expectKept(duplicate)
    })
  })

  describe('a credit balance (credit design §8.3, Review Focus 10)', () => {
    const counted = () => onJih((tx) => countInactiveProfiles(tx, JIH, CUTOFF))
    const plant = (profileId: string, amountMinor: number) =>
      onJih((tx) => plantCredit(tx, profileId, amountMinor, OLD))

    it('the count shown is what the job processes: a positive balance stays out, a zero one goes', async () => {
      await runJob()
      expect(await counted()).toBe(0)

      const holding = await oldProfile()
      await plant(holding, 50_000)
      const spent = await oldProfile()
      await plant(spent, 50_000)
      await plant(spent, -50_000)
      const noAccount = await oldProfile()
      const survivor = await oldProfile()
      const duplicate = await mergedDuplicate(survivor)
      await plant(duplicate, 1_000)

      expect(await counted()).toBe(2)
      await runJob()
      await expectKept(holding)
      await expectKept(survivor)
      await expectAnonymisedByJob(spent)
      await expectAnonymisedByJob(noAccount)
      expect(await counted()).toBe(0)
      expect(await onJih((tx) => creditBalance(tx, holding))).toBe(50_000)

      // Once spent, the same profile counts again, so the rule never strands it either.
      await plant(holding, -50_000)
      expect(await counted()).toBe(1)
      await runJob()
      await expectAnonymisedByJob(holding)
      await plant(duplicate, -1_000)
      await runJob()
    })

    it('re-checked under the lock: a balance that arrived after the listing keeps the profile', async () => {
      const profileId = await oldProfile()
      const original = erasure().eraseInactive.bind(erasure())
      jest.spyOn(erasure(), 'eraseInactive').mockImplementationOnce(async (tx, id, at, stillInactive) => {
        await plantCredit(tx, id, 5_000, OLD)
        return original(tx, id, at, stillInactive)
      })
      await runJob()
      await expectKept(profileId)
      await plant(profileId, -5_000)
      await runJob()
    })
  })

  describe('the job', () => {
    it('writes one entry as the system, and a second run changes nothing', async () => {
      const profileId = await oldProfile()
      await runJob()
      const entries = await entriesOf(profileId)
      expect(entries).toEqual([
        {
          actorKind: 'system',
          actorAccountId: null,
          newValues: expect.objectContaining({ trigger: 'inactivity', survivorId: profileId }),
        },
      ])
      await runJob(new Date(now.getTime() + 3_600_000))
      await expectAnonymisedByJob(profileId)
      expect(await entriesOf(profileId)).toEqual(entries)
    })

    it('leaves a profile that turned active after it was listed (§6: re-checked under the lock)', async () => {
      const profileId = await oldProfile()
      const service = erasure()
      const eraseInactive = service.eraseInactive.bind(service)
      jest.spyOn(service, 'eraseInactive').mockImplementation((tx, id, at, stillInactive) =>
        eraseInactive(tx, id, at, async () => {
          if (id === profileId) await bookingInTx(tx, id)
          return stillInactive()
        }),
      )
      await runJob()
      await expectKept(profileId)
    })

    it('skips a suspended centre and catches up on reactivation', async () => {
      const profileId = await oldProfile()
      await db.centre.update({ where: { id: JIH }, data: { status: CentreStatus.suspended, suspendedAt: now } })
      await runJob()
      await expectKept(profileId)
      await db.centre.update({ where: { id: JIH }, data: { status: CentreStatus.active, suspendedAt: null } })
      await runJob()
      await expectAnonymisedByJob(profileId)
    })

    it('stops a centre suspended between two batches', async () => {
      const service = erasure()
      const eraseInactive = service.eraseInactive.bind(service)
      const ids = await bulkOldProfiles(201)
      jest.spyOn(service, 'eraseInactive').mockImplementation((tx, id, at, stillInactive) => {
        // The last of the first batch: the suspension commits with it.
        if (id === [...ids].sort()[199])
          return eraseInactive(tx, id, at, stillInactive).then(async (erased) => {
            await tx.$executeRaw`RESET ROLE`
            await tx.centre.update({ where: { id: JIH }, data: { status: CentreStatus.suspended, suspendedAt: now } })
            return erased
          })
        return eraseInactive(tx, id, at, stillInactive)
      })
      await runJob()
      await db.centre.update({ where: { id: JIH }, data: { status: CentreStatus.active, suspendedAt: null } })
      expect(await onJih((tx) => tx.customerProfile.count({ where: { id: { in: ids }, anonymisedAt: null } }))).toBe(1)
      jest.restoreAllMocks()
      await runJob()
      expect(await onJih((tx) => tx.customerProfile.count({ where: { id: { in: ids }, anonymisedAt: null } }))).toBe(0)
    }, 120_000)

    it('walks a centre in batches of 200, each its own transaction', async () => {
      const ids = await bulkOldProfiles(201)
      const run = jest.spyOn(app.get(TenantDb), 'run')
      await runJob()
      // Two batches of profiles and one of documents.
      expect(run.mock.calls.filter(([centreId]) => centreId === JIH)).toHaveLength(3)
      expect(await onJih((tx) => tx.customerProfile.count({ where: { id: { in: ids }, anonymisedAt: null } }))).toBe(0)
    }, 120_000)

    describe('the login (§2.4)', () => {
      /** A login with a profile at each centre given, all long inactive. */
      const login = async (centres: readonly string[]) => {
        const subject = randomUUID()
        const email = `stary.${subject}@example.cz`
        keycloakAdminFake.addUser({ id: subject, email, emailVerified: true, realmRoles: [] })
        const { id: accountId } = await db.userAccount.create({
          data: { keycloakSubject: subject, email, firstName: 'Karel', lastName: 'Starý' },
          select: { id: true },
        })
        const profiles = new Map<string, string>()
        for (const centreId of centres)
          profiles.set(
            centreId,
            await inCentre(db, centreId, async (tx) => {
              const { id } = await tx.customerProfile.create({
                data: { centreId, userAccountId: accountId, emailNormalized: email, language: 'cs', createdAt: OLD },
                select: { id: true },
              })
              await tx.person.create({
                data: { centreId, customerProfileId: id, firstName: 'Karel', lastName: 'Starý' },
              })
              return id
            }),
          )
        return { subject, email, accountId, profiles }
      }
      const mirror = (accountId: string) =>
        db.userAccount.findUniqueOrThrow({
          where: { id: accountId },
          select: { email: true, firstName: true, erasedAt: true },
        })

      beforeEach(() => {
        keycloakAdminFake.reset()
      })

      afterEach(() => {
        keycloakAdminFake.reset()
      })

      it('follows the last profile: the Keycloak user goes and the mirror is stripped', async () => {
        const who = await login([JIH])
        await runJob()
        await expectAnonymisedByJob(who.profiles.get(JIH) ?? '')
        expect(keycloakAdminFake.users.has(who.subject)).toBe(false)
        const account = await mirror(who.accountId)
        expect(account.email).toBe(`deleted+${who.accountId}@invalid`)
        expect(account.firstName).toBeNull()
        expect(account.erasedAt).not.toBeNull()
      })

      it('stays while a profile at another centre is active', async () => {
        const who = await login([JIH, SEVER])
        await inCentre(db, SEVER, (tx) =>
          tx.customerProfile.update({
            where: { id: who.profiles.get(SEVER) },
            data: { lastActivityAt: monthsAgo(1) },
          }),
        )
        await runJob()
        await expectAnonymisedByJob(who.profiles.get(JIH) ?? '')
        expect(await anonymisedAtOf(who.profiles.get(SEVER) ?? '', SEVER)).toBeNull()
        expect(keycloakAdminFake.users.has(who.subject)).toBe(true)
        expect((await mirror(who.accountId)).email).toBe(who.email)
      })

      it('a Keycloak outage leaves the removal to the hourly task, and the run succeeds', async () => {
        const who = await login([JIH])
        keycloakAdminFake.failUserDelete = true
        await runJob()
        await expectAnonymisedByJob(who.profiles.get(JIH) ?? '')
        expect(keycloakAdminFake.users.has(who.subject)).toBe(true)
        const account = await mirror(who.accountId)
        expect(account.email).toBe(`deleted+${who.accountId}@invalid`)
        expect(account.erasedAt).toBeNull()
      })
    })

    it('logs a failing centre by id, goes on with the others and fails the run', async () => {
      const jihProfile = await oldProfile()
      const sever = await severProfile()
      const service = erasure()
      const eraseInactive = service.eraseInactive.bind(service)
      jest.spyOn(service, 'eraseInactive').mockImplementation((tx, id, at, stillInactive) => {
        if (id === jihProfile) return Promise.reject(new RangeError('Karel Starý'))
        return eraseInactive(tx, id, at, stillInactive)
      })
      const error = jest.spyOn(logger(), 'error')
      await expect(runJob()).rejects.toThrow('Customers could not be anonymised in 1 centre(s).')
      expect(error).toHaveBeenCalledWith({
        message: 'Customers of a centre could not be anonymised',
        code: 'CUSTOMER_ANONYMISE_FAILED',
        centreId: JIH,
        reason: 'RangeError',
      })
      await expectKept(jihProfile)
      expect(await anonymisedAtOf(sever, SEVER)).toEqual(now)
    })

    it('logs counts only', async () => {
      await runJob()
      const profileId = await oldProfile()
      const log = jest.spyOn(logger(), 'log')
      await runJob()
      await expectAnonymisedByJob(profileId)
      expect(log).toHaveBeenCalledWith({
        message: 'Inactive customers anonymised',
        code: 'CUSTOMER_ANONYMISE_DONE',
        centres: expect.any(Number),
        anonymised: 1,
        documents: 0,
        failedCentres: 0,
      })
    })

    it('boots on its own root module, never AppModule', async () => {
      const { context } = await createTestTaskContext(CustomerDataCronModule)
      try {
        await expect(context.get(CustomerAnonymiseTask).run(now)).resolves.toBeUndefined()
      } finally {
        await context.close()
      }
    })

    it('stays out of the dev loop, which runs on the shared database', () => {
      const loop = readFileSync(join(__dirname, '../../scripts/notifications-loop.mjs'), 'utf8')
      expect(loop).not.toContain("name: 'customer-anonymise'")
    })

    /** A booking landing between the job's list and its lock. */
    const bookingInTx = (tx: Parameters<Parameters<TenantDb['run']>[1]>[0], profileId: string) => {
      slot += 1
      const startsAt = new Date(now.getTime() - slot * DAY_MS)
      return cardBooking(tx, { profileId, startsAt, status: 'completed' })
    }
    const bulkOldProfiles = (count: number) =>
      onJih(async (tx) => {
        const created = await tx.customerProfile.createManyAndReturn({
          data: Array.from({ length: count }, () => ({ centreId: JIH, language: 'cs' as const, createdAt: OLD })),
          select: { id: true },
        })
        await tx.person.createMany({
          data: created.map(({ id }) => ({
            centreId: JIH,
            customerProfileId: id,
            firstName: 'Hromadný',
            lastName: 'Zákazník',
          })),
        })
        return created.map(({ id }) => id)
      })
  })

  describe('the document sweep (§5.4)', () => {
    const store = () => app.get(DocumentStore, { strict: false })
    const document = async (
      subjectProfileId: string,
      retainUntil: string,
      sensitivity: DocumentSensitivity = DocumentSensitivity.personal,
    ) => {
      const id = randomUUID()
      const storageKey = `${JIH}/${id}.pdf`
      await onJih((tx) =>
        tx.document.create({
          data: {
            id,
            centreId: JIH,
            subjectProfileId,
            kind: 'receipt_pdf',
            sensitivity,
            storageKey,
            retainUntil: new Date(`${retainUntil}T00:00:00.000Z`),
            contentType: 'application/pdf',
            byteSize: 1,
            sha256: 'a'.repeat(64),
          },
        }),
      )
      await store().put(storageKey, Buffer.from('x'))
      return { id, storageKey }
    }
    const hasFile = (storageKey: string) =>
      store()
        .open(storageKey)
        .then(
          (bytes) => {
            bytes.destroy()
            return true
          },
          () => false,
        )
    const hasRow = async (id: string) => (await onJih((tx) => tx.document.count({ where: { id } }))) === 1

    it('removes a personal document of an anonymised subject once its retention ended, row and bytes', async () => {
      const subject = await oldProfile()
      const live = await oldProfile(monthsAgo(2))
      const retained = await document(subject, '2036-12-31')
      await runJob()
      await expectAnonymisedByJob(subject)
      expect(await hasRow(retained.id)).toBe(true)

      const yesterday = await document(subject, '2026-11-09')
      const special = await document(subject, '2026-11-09', DocumentSensitivity.special_category)
      const today = await document(subject, '2026-11-10')
      const internal = await document(subject, '2026-11-09', DocumentSensitivity.internal)
      const ofLive = await document(live, '2026-11-09')
      const log = jest.spyOn(logger(), 'log')
      await runJob()
      expect(log).toHaveBeenCalledWith(expect.objectContaining({ code: 'CUSTOMER_ANONYMISE_DONE', documents: 2 }))
      for (const gone of [yesterday, special]) {
        expect(await hasRow(gone.id)).toBe(false)
        expect(await hasFile(gone.storageKey)).toBe(false)
      }
      for (const kept of [retained, today, internal, ofLive]) {
        expect(await hasRow(kept.id)).toBe(true)
        expect(await hasFile(kept.storageKey)).toBe(true)
      }
    })
  })
})
