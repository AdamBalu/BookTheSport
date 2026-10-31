import { INestApplicationContext } from '@nestjs/common'

import { GroupJoinRule, GroupMembershipSource, GroupValidityKind } from '../../generated/prisma'
import { CENTRE_IDS, seedCentres } from '../../prisma/seed/centres.seed'
import { seedIdentities } from '../../prisma/seed/identities.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { addDays, fromLocalDate } from '../../src/catalogue/availability/local-time'
import { CustomerCronModule } from '../../src/customer/cron/customer-cron.module'
import { StudentStatusExpiryTask } from '../../src/customer/cron/student-status-expiry.task'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { createTestTaskContext } from '../create-app'
import { anonymisedColumns } from '../utils/anonymised.utils'
import { inCentre } from '../utils/centre.utils'

const JIH = CENTRE_IDS.jih
const SEVER = CENTRE_IDS.sever
const JANA = PEOPLE_IDS.jihCustomer
const JANA_SEVER = 'c2000000-0000-4000-8000-000000000102'
const WALK_IN = 'c2000000-0000-4000-8000-000000000201'
const NOW = new Date('2026-10-31T09:00:00.000Z')
const TODAY = '2026-10-31'
const D14 = addDays(TODAY, 14)
const GROUP = 'd0000000-0000-4000-8000-000000000001'
const SEVER_GROUP = 'd0000000-0000-4000-8000-000000000002'
const MONTHS_GROUP = 'd0000000-0000-4000-8000-000000000003'

const groupOf = (centreId: string) => (centreId === JIH ? GROUP : SEVER_GROUP)

/**
 * STU-2: one `student_status_expiry` row per membership and end date, 14 days ahead, on `CustomerCronModule`, never
 * `AppModule`. Reruns add nothing, a renewal gets no reminder for its old date, merged and deleted profiles are
 * skipped, and each centre's step sees only its own rows (RLS through `TenantDb.run`). Nothing is sent.
 */
describe('StudentStatusExpiryTask', () => {
  let context: INestApplicationContext
  let db: ExtendedPrismaClient
  let task: StudentStatusExpiryTask

  const member = (
    validUntil: string | null,
    {
      centreId = JIH,
      profileId = JANA,
      groupId = groupOf(centreId),
      validFrom = addDays(TODAY, -100),
      source = GroupMembershipSource.desk_verified,
    }: {
      centreId?: string
      profileId?: string
      groupId?: string
      validFrom?: string
      source?: GroupMembershipSource
    } = {},
  ) =>
    inCentre(db, centreId, (tx) =>
      tx.customerGroupMembership.create({
        data: {
          centreId,
          groupId,
          customerProfileId: profileId,
          source,
          validFrom: fromLocalDate(validFrom),
          validUntil: validUntil === null ? null : fromLocalDate(validUntil),
        },
      }),
    )
  const outbox = (centreId: string = JIH) =>
    inCentre(db, centreId, (tx) =>
      // The PGlite owner is a superuser, which bypasses even FORCE RLS: owner reads filter the centre explicitly.
      tx.notificationOutbox.findMany({
        where: { centreId, deletedAt: null },
        select: { kind: true, dedupeKey: true, recipientProfileId: true, language: true, payload: true, status: true },
        orderBy: { dedupeKey: 'asc' },
      }),
    )

  beforeAll(async () => {
    ;({ context, db } = await createTestTaskContext(CustomerCronModule))
    await seedCentres(db)
    await seedIdentities(db)
    const group = (id: string, name: string, validityKind: GroupValidityKind) => ({
      id,
      name,
      sortOrder: 1,
      joinRule: GroupJoinRule.desk_verified,
      validityKind,
    })
    await inCentre(db, JIH, (tx) =>
      tx.customerGroup.createMany({
        data: [
          { centreId: JIH, ...group(GROUP, 'Studenti', GroupValidityKind.document) },
          { centreId: JIH, ...group(MONTHS_GROUP, 'Senioři', GroupValidityKind.months), validityMonths: 12 },
        ],
      }),
    )
    await inCentre(db, SEVER, (tx) =>
      tx.customerGroup.create({
        data: { centreId: SEVER, ...group(SEVER_GROUP, 'Students', GroupValidityKind.document) },
      }),
    )
    task = context.get(StudentStatusExpiryTask)
  })

  afterEach(async () => {
    for (const centreId of [JIH, SEVER])
      await inCentre(db, centreId, async (tx) => {
        await tx.notificationOutbox.deleteMany({ where: { centreId } })
        await tx.customerGroupMembership.deleteMany({ where: { centreId } })
        await tx.customerProfile.updateMany({
          where: { id: { in: [JANA, WALK_IN] } },
          data: { mergedIntoId: null, mergedAt: null },
        })
      })
  })

  afterAll(async () => {
    await context.close()
  })

  it('writes one row for a status ending in 14 days, and a rerun adds nothing', async () => {
    const { id } = await member(D14)

    await task.run(NOW)
    await task.run(NOW)

    const payload = { membershipId: id, groupId: GROUP, validUntil: D14 }
    expect(await outbox()).toEqual([
      {
        kind: 'student_status_expiry',
        dedupeKey: `student_status_expiry:${String(id)}:${D14}`,
        recipientProfileId: JANA,
        language: 'cs',
        payload,
        status: 'pending',
      },
    ])
  })

  it('ignores ends further ahead, and makes up a run missed up to 3 days ago, but no earlier', async () => {
    await member(addDays(TODAY, 15))
    await member(addDays(TODAY, 11), { profileId: WALK_IN })
    await member(addDays(TODAY, 10), { profileId: 'c2000000-0000-4000-8000-000000000103' })

    await task.run(NOW)

    expect((await outbox()).map((row) => row.recipientProfileId)).toEqual([WALK_IN])
  })

  it('reads the date of the centre, not of the server: 23:30 UTC is already tomorrow in Prague', async () => {
    await member(addDays(TODAY, 15))

    await task.run(new Date(`${TODAY}T23:30:00.000Z`))

    expect(await outbox()).toHaveLength(1)
  })

  it('skips an unverified claim, a revoked status, an open end and another validity rule', async () => {
    await member(D14, { source: GroupMembershipSource.customer_claimed })
    const revoked = await member(D14, { profileId: WALK_IN })
    await inCentre(db, JIH, (tx) =>
      tx.customerGroupMembership.update({ where: { id: revoked.id }, data: { revokedAt: NOW } }),
    )
    await member(null, { profileId: 'c2000000-0000-4000-8000-000000000103' })
    await member(D14, { groupId: MONTHS_GROUP, profileId: 'c2000000-0000-4000-8000-000000000104' })

    await task.run(NOW)

    expect(await outbox()).toEqual([])
  })

  describe('a renewal', () => {
    it('in place, before the reminder: nothing for the old date, one row for the new date when it comes', async () => {
      const { id } = await member(D14)
      const renewed = addDays(TODAY, 300)
      await inCentre(db, JIH, (tx) =>
        tx.customerGroupMembership.update({ where: { id }, data: { validUntil: fromLocalDate(renewed) } }),
      )

      await task.run(NOW)
      expect(await outbox()).toEqual([])

      await task.run(new Date(fromLocalDate(addDays(renewed, -14)).getTime() + 12 * 3_600_000))
      expect((await outbox()).map((row) => row.dedupeKey)).toEqual([`student_status_expiry:${String(id)}:${renewed}`])
    })

    it('by a later row: nothing for the earlier row', async () => {
      await member(D14)
      await member(addDays(TODAY, 300), { validFrom: addDays(D14, 1) })

      await task.run(NOW)

      expect(await outbox()).toEqual([])
    })

    it('after the reminder was queued: no second row for the old date, and the new date gets its own in time', async () => {
      const { id } = await member(D14)
      await task.run(NOW)
      const renewed = addDays(TODAY, 300)
      await inCentre(db, JIH, (tx) =>
        tx.customerGroupMembership.update({ where: { id }, data: { validUntil: fromLocalDate(renewed) } }),
      )

      await task.run(NOW)
      expect((await outbox()).map((row) => row.dedupeKey)).toEqual([`student_status_expiry:${String(id)}:${D14}`])

      await task.run(new Date(fromLocalDate(addDays(renewed, -14)).getTime() + 12 * 3_600_000))
      expect((await outbox()).map((row) => row.dedupeKey)).toEqual([
        `student_status_expiry:${String(id)}:${D14}`,
        `student_status_expiry:${String(id)}:${renewed}`,
      ])
    })
  })

  describe('skipped profiles', () => {
    it('a merged profile gets nothing', async () => {
      await member(D14, { profileId: WALK_IN })
      await inCentre(db, JIH, (tx) =>
        tx.customerProfile.update({ where: { id: WALK_IN }, data: { mergedIntoId: JANA, mergedAt: NOW } }),
      )

      await task.run(NOW)

      expect(await outbox()).toEqual([])
    })

    it('a deleted profile gets nothing', async () => {
      const gone = await inCentre(db, JIH, (tx) =>
        tx.customerProfile.create({
          data: { centreId: JIH, language: 'cs', ...anonymisedColumns(NOW) },
          select: { id: true },
        }),
      )
      await member(D14, { profileId: gone.id })

      await task.run(NOW)

      expect(await outbox()).toEqual([])
    })
  })

  describe('tenant isolation', () => {
    it("each centre's row carries its own centre, profile and language, and one sweep leaves the other's alone", async () => {
      await member(D14)
      const sever = await member(D14, { centreId: SEVER, profileId: JANA_SEVER })

      await task.run(NOW)
      await task.run(NOW)

      expect(await outbox(JIH)).toEqual([
        expect.objectContaining({ recipientProfileId: JANA, language: 'cs', status: 'pending' }),
      ])
      expect(await outbox(SEVER)).toEqual([
        {
          kind: 'student_status_expiry',
          dedupeKey: `student_status_expiry:${String(sever.id)}:${D14}`,
          recipientProfileId: JANA_SEVER,
          language: 'en',
          payload: { membershipId: sever.id, groupId: SEVER_GROUP, validUntil: D14 },
          status: 'pending',
        },
      ])
    })

    it('a centre that is not active is skipped', async () => {
      await member(D14, { centreId: SEVER, profileId: JANA_SEVER })
      await db.centre.update({ where: { id: SEVER }, data: { status: 'suspended', suspendedAt: NOW } })

      try {
        await task.run(NOW)
      } finally {
        await db.centre.update({ where: { id: SEVER }, data: { status: 'active', suspendedAt: null } })
      }

      expect(await outbox(SEVER)).toEqual([])
    })
  })
})
