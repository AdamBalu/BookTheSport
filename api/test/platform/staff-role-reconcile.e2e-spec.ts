import { INestApplicationContext } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { ClsService } from 'nestjs-cls'

import { RestoreStatus, SnapshotStatus, StaffRole } from '../../generated/prisma'
import { CENTRE_IDS, seedCentres } from '../../prisma/seed/centres.seed'
import { seedIdentities, TEST_IDENTITIES, TestUsername } from '../../prisma/seed/identities.seed'
import { ActorContextStore } from '../../src/auth/authorization/actor-context.store'
import { StaffRoleEnum } from '../../src/auth/authorization/staff-role.enum'
import { PlatformCronModule } from '../../src/platform/cron/platform-cron.module'
import { StaffRoleReconcileTask } from '../../src/platform/cron/staff-role-reconcile.task'
import { WebHostsEnsureTask } from '../../src/platform/cron/web-hosts-ensure.task'
import { DataJobRunner } from '../../src/platform/snapshots/data-job.runner'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { StaffService } from '../../src/staff/staff.service'
import { PlatformStepStore } from '../../src/tenancy/platform-step.store'
import { createTestTaskContext } from '../create-app'
import { keycloakAdminFake } from '../mocks/keycloak-admin.mock'
import { accountIdOf } from '../utils/auth.utils'
import { inCentre } from '../utils/centre.utils'

const HOUR_MS = 3_600_000
/** INVITATION_LIFESPAN_HOURS in test/config/.env.test. */
const LIFESPAN_HOURS = 72
const RUNNING_RESTORE_ID = '0190a000-0000-7000-8000-000000000001'
const RUNNING_SNAPSHOT_ID = '0190a000-0000-7000-8000-000000000002'

/** Booted like `src/cron/staff-role-reconcile.ts`: `PlatformCronModule`, not `AppModule`. */
describe('StaffRoleReconcileTask (ADR-0035 draft, design §10 T6)', () => {
  let context: INestApplicationContext
  let db: ExtendedPrismaClient

  beforeAll(async () => {
    ;({ context, db } = await createTestTaskContext(PlatformCronModule, async (owner) => {
      await seedCentres(owner)
      await seedIdentities(owner)
      // A live api's data jobs, running while the cron process boots (T6 review, HIGH 1).
      await owner.centreSnapshot.create({
        data: { id: RUNNING_SNAPSHOT_ID, centreId: CENTRE_IDS.sever, kind: 'manual', status: SnapshotStatus.running },
      })
      await owner.centreRestore.create({
        data: {
          id: RUNNING_RESTORE_ID,
          centreId: CENTRE_IDS.jih,
          snapshotId: RUNNING_SNAPSHOT_ID,
          status: RestoreStatus.running,
        },
      })
    }))
  })

  beforeEach(async () => {
    // The seed's memberships only (its upsert neither undeletes a row nor removes one a spec added).
    const extra = [await accountIdOf(db, 'test-platform-admin'), await accountIdOf(db, 'test-sever-admin')]
    await inCentre(db, CENTRE_IDS.jih, async (tx) => {
      await tx.staffMember.deleteMany({ where: { centreId: CENTRE_IDS.jih, userAccountId: { in: extra } } })
      await tx.staffMember.updateMany({ where: { centreId: CENTRE_IDS.jih }, data: { deletedAt: null } })
    })
    await seedIdentities(db)
    keycloakAdminFake.reset()
    const txHost = context.get(TransactionHost)
    const platformStep = context.get(PlatformStepStore)
    keycloakAdminFake.txProbe = () => txHost.isTransactionActive() || platformStep.isActive()
  })

  afterAll(async () => {
    await context.close()
  })

  const hoursAgo = (hours: number) => new Date(Date.now() - hours * HOUR_MS)
  const run = () => context.get(StaffRoleReconcileTask).run()
  const userOf = (identity: TestUsername) => keycloakAdminFake.users.get(TEST_IDENTITIES[identity].subject)
  const rolesOf = (identity: TestUsername) => userOf(identity)?.realmRoles
  const revoked = () => [...keycloakAdminFake.revokedRoles].sort()
  const revocationOf = (identity: TestUsername) => `${TEST_IDENTITIES[identity].subject}:staff`
  const operations = () => keycloakAdminFake.calls.map((call) => call.operation)

  it('skips an account in erasure: Keycloak is not asked about a deleted user (customer-data-gdpr design §2.4)', async () => {
    const accountId = await accountIdOf(db, 'test-reception')
    await db.$executeRaw`SELECT app_account_erasure(${accountId}::uuid, 'request')`
    const asked: (string | undefined)[] = []
    keycloakAdminFake.beforeCall = (_operation, userId) => {
      asked.push(userId)
      return Promise.resolve()
    }
    try {
      await run()
      expect(asked).not.toContain(TEST_IDENTITIES['test-reception'].subject)
      expect(asked.length).toBeGreaterThan(0)
    } finally {
      keycloakAdminFake.beforeCall = null
      await db.userAccount.update({ where: { id: accountId }, data: { erasureRequestedAt: null } })
    }
  })

  async function setMember(
    identity: TestUsername,
    centreId: string,
    data: { deactivatedAt?: Date | null; deletedAt?: Date; invitationSentAt?: Date | null; updatedAt: Date },
  ): Promise<void> {
    const userAccountId = await accountIdOf(db, identity)
    await inCentre(db, centreId, (tx) =>
      tx.staffMember.update({ where: { centreId_userAccountId: { centreId, userAccountId } }, data }),
    )
  }

  async function addMember(
    identity: TestUsername,
    centreId: string,
    data: { deactivatedAt: Date | null; activatedAt: Date | null; updatedAt: Date },
  ): Promise<void> {
    const userAccountId = await accountIdOf(db, identity)
    await inCentre(db, centreId, (tx) =>
      tx.staffMember.upsert({
        where: { centreId_userAccountId: { centreId, userAccountId } },
        create: { centreId, userAccountId, role: StaffRole.reception, ...data },
        update: data,
      }),
    )
  }

  it('boots without the api lifecycle: running exports and restores stay running (T6 review)', async () => {
    expect(() => context.get(DataJobRunner, { strict: false })).toThrow()
    await run()
    expect(await db.centreRestore.findUniqueOrThrow({ where: { id: RUNNING_RESTORE_ID } })).toEqual(
      expect.objectContaining({ status: RestoreStatus.running, failureCode: null, finishedAt: null }),
    )
    expect(await db.centreSnapshot.findUniqueOrThrow({ where: { id: RUNNING_SNAPSHOT_ID } })).toEqual(
      expect.objectContaining({ status: SnapshotStatus.running, failureCode: null, finishedAt: null }),
    )
  })

  it('keeps staff on the seed: activated members and an invitation within the lifespan', async () => {
    await run()
    expect(keycloakAdminFake.revokedRoles).toEqual([])
    for (const identity of [
      'test-reception',
      'test-reception-refund',
      'test-centre-admin',
      'test-invited-reception',
      'test-sever-admin',
      'test-sever-reception',
    ] as const) {
      expect({ identity, roles: rolesOf(identity) }).toEqual({ identity, roles: ['staff'] })
    }
    expect(operations()).not.toContain('POST /users/:id/role-mappings/realm')
  })

  it('grants staff to a keeping member who lacks it (a revoke that raced a reactivation, healed)', async () => {
    const user = userOf('test-reception-refund')
    if (user) user.realmRoles = []
    await run()
    expect(rolesOf('test-reception-refund')).toEqual(['staff'])
    expect(keycloakAdminFake.revokedRoles).toEqual([])
  })

  it('revokes staff from a deactivated member, with no transaction open during a Keycloak call', async () => {
    await setMember('test-reception', CENTRE_IDS.jih, { deactivatedAt: hoursAgo(2), updatedAt: hoursAgo(2) })
    await run()
    expect(revoked()).toEqual([revocationOf('test-reception')])
    expect(rolesOf('test-reception')).toEqual([])
    expect(rolesOf('test-reception-refund')).toEqual(['staff'])
    expect(keycloakAdminFake.calls.length).toBeGreaterThan(0)
    expect(keycloakAdminFake.calls.filter((call) => call.txActive !== false)).toEqual([])

    // Idempotent: the next run finds the role gone and changes nothing.
    keycloakAdminFake.revokedRoles = []
    await run()
    expect(keycloakAdminFake.revokedRoles).toEqual([])
  })

  it('revokes staff from a soft-deleted membership and from an invitation past the lifespan', async () => {
    await setMember('test-reception', CENTRE_IDS.jih, { deletedAt: hoursAgo(1), updatedAt: hoursAgo(1) })
    await setMember('test-invited-reception', CENTRE_IDS.jih, {
      invitationSentAt: hoursAgo(LIFESPAN_HOURS + 1),
      updatedAt: hoursAgo(LIFESPAN_HOURS + 1),
    })
    await run()
    expect(revoked()).toEqual([revocationOf('test-reception'), revocationOf('test-invited-reception')].sort())
  })

  it('keeps staff while the invitation is in flight (membership written, e-mail not yet recorded)', async () => {
    await setMember('test-invited-reception', CENTRE_IDS.jih, { invitationSentAt: null, updatedAt: new Date() })
    await run()
    expect(keycloakAdminFake.revokedRoles).toEqual([])

    await setMember('test-invited-reception', CENTRE_IDS.jih, { invitationSentAt: null, updatedAt: hoursAgo(1) })
    await run()
    expect(revoked()).toEqual([revocationOf('test-invited-reception')])
  })

  it('never grants staff for an expired invitation, even with a fresh membership write (in flight: left alone)', async () => {
    await setMember('test-invited-reception', CENTRE_IDS.jih, {
      invitationSentAt: hoursAgo(LIFESPAN_HOURS + 1),
      updatedAt: new Date(),
    })
    const user = userOf('test-invited-reception')
    if (user) user.realmRoles = []
    await run()
    expect(rolesOf('test-invited-reception')).toEqual([])
    expect(keycloakAdminFake.revokedRoles).toEqual([])
    expect(keycloakAdminFake.calls.filter((call) => call.operation.startsWith('POST'))).toEqual([])
  })

  it('keeps staff when another centre still has an active, activated membership', async () => {
    await addMember('test-sever-admin', CENTRE_IDS.jih, {
      deactivatedAt: hoursAgo(5),
      activatedAt: hoursAgo(10),
      updatedAt: hoursAgo(5),
    })
    await run()
    expect(keycloakAdminFake.revokedRoles).toEqual([])
    expect(rolesOf('test-sever-admin')).toEqual(['staff'])
  })

  it('never touches a platform admin: no revoke with a deactivated membership, no grant with an active one', async () => {
    await addMember('test-platform-admin', CENTRE_IDS.jih, {
      deactivatedAt: hoursAgo(5),
      activatedAt: hoursAgo(10),
      updatedAt: hoursAgo(5),
    })
    await run()
    expect(keycloakAdminFake.revokedRoles).toEqual([])
    expect(rolesOf('test-platform-admin')).toEqual(['platform_admin'])
    // Effective roles are read, the direct mappings never: no revocation is even attempted.
    expect(operations()).not.toContain('GET /users/:id/role-mappings/realm')

    await addMember('test-platform-admin', CENTRE_IDS.jih, {
      deactivatedAt: null,
      activatedAt: hoursAgo(10),
      updatedAt: hoursAgo(5),
    })
    await run()
    expect(rolesOf('test-platform-admin')).toEqual(['platform_admin'])
    expect(operations()).not.toContain('POST /users/:id/role-mappings/realm')
  })

  it('leaves staff held only through a group or composite alone (inherited)', async () => {
    await setMember('test-reception', CENTRE_IDS.jih, { deactivatedAt: hoursAgo(2), updatedAt: hoursAgo(2) })
    const user = userOf('test-reception')
    if (user) {
      user.realmRoles = []
      user.inheritedRoles = ['staff']
    }
    await run()
    expect(keycloakAdminFake.revokedRoles).toEqual([])
    expect(operations()).not.toContain('DELETE /users/:id/role-mappings/realm')
    expect(user?.inheritedRoles).toEqual(['staff'])
  })

  it('decides each account right before its Keycloak call: a change after the list was read is honoured', async () => {
    // test-reception (…201) is handled before test-reception-refund (…202); both deactivated when the list is read.
    await setMember('test-reception', CENTRE_IDS.jih, { deactivatedAt: hoursAgo(2), updatedAt: hoursAgo(2) })
    await setMember('test-reception-refund', CENTRE_IDS.jih, { deactivatedAt: hoursAgo(2), updatedAt: hoursAgo(2) })
    const first = TEST_IDENTITIES['test-reception'].subject
    let reactivated = false
    keycloakAdminFake.beforeCall = async (_operation, userId) => {
      if (reactivated || userId !== first) return
      reactivated = true
      // An admin reactivates the second member while the task works on the first.
      await setMember('test-reception-refund', CENTRE_IDS.jih, { deactivatedAt: null, updatedAt: new Date() })
    }
    await run()
    expect(reactivated).toBe(true)
    expect(revoked()).toEqual([revocationOf('test-reception')])
    expect(rolesOf('test-reception-refund')).toEqual(['staff'])
  })

  it('heals the race with an invitation: a revoke between the first grant and the membership commit', async () => {
    await setMember('test-reception', CENTRE_IDS.jih, { deactivatedAt: hoursAgo(2), updatedAt: hoursAgo(2) })
    const user = userOf('test-reception')
    if (user) user.realmRoles = []
    let raced = false
    keycloakAdminFake.afterCall = async (operation) => {
      if (raced || operation !== 'POST /users/:id/role-mappings/realm') return
      raced = true
      // The nightly run lands right after invite's grant, before its membership step commits.
      await run()
    }
    await context.get(ClsService).run(() => {
      // As on the platform's first-admin route: the invitation's audit entry needs a platform admin actor.
      context.get(ActorContextStore, { strict: false }).set({
        subject: TEST_IDENTITIES['test-platform-admin'].subject,
        email: TEST_IDENTITIES['test-platform-admin'].email,
        emailVerified: true,
        twoFactor: true,
        platformAdmin: true,
        staff: null,
        support: null,
      })
      return context.get(StaffService).invite(CENTRE_IDS.jih, {
        staff: {
          email: TEST_IDENTITIES['test-reception'].email,
          role: StaffRoleEnum.RECEPTION,
          canRefund: false,
          canExport: false,
          firstName: 'Test',
          lastName: 'Reception',
        },
        redirectUri: 'http://jih.bookthesport.test/',
        actorSubject: TEST_IDENTITIES['test-platform-admin'].subject,
      })
    })
    expect(raced).toBe(true)
    // The racing run revoked it; the grant after the commit restored it.
    expect(revoked()).toEqual([revocationOf('test-reception')])
    expect(rolesOf('test-reception')).toEqual(['staff'])
  })

  it('skips an account deleted in Keycloak and an account that no longer holds staff', async () => {
    await setMember('test-reception', CENTRE_IDS.jih, { deactivatedAt: hoursAgo(2), updatedAt: hoursAgo(2) })
    await setMember('test-reception-refund', CENTRE_IDS.jih, { deactivatedAt: hoursAgo(2), updatedAt: hoursAgo(2) })
    keycloakAdminFake.users.delete(TEST_IDENTITIES['test-reception'].subject)
    const refund = userOf('test-reception-refund')
    if (refund) refund.realmRoles = []
    await expect(run()).resolves.toBeUndefined()
    expect(keycloakAdminFake.revokedRoles).toEqual([])
  })

  it('fails the run when Keycloak is unavailable, and reconciles on the next run', async () => {
    await setMember('test-reception', CENTRE_IDS.jih, { deactivatedAt: hoursAgo(2), updatedAt: hoursAgo(2) })
    keycloakAdminFake.down = true
    await expect(run()).rejects.toThrow('6 staff role(s) could not be reconciled.')
    keycloakAdminFake.down = false
    expect(rolesOf('test-reception')).toEqual(['staff'])
    await run()
    expect(revoked()).toEqual([revocationOf('test-reception')])
  })

  describe('WebHostsEnsureTask (design §4)', () => {
    it("restores a centre host's URIs lost to a write outside the api, under the session lock", async () => {
      const web = keycloakAdminFake.clients['client-uuid-web']
      if (web) web.redirectUris = web.redirectUris.filter((uri) => uri !== 'http://jih.bookthesport.test/*')
      await context.get(WebHostsEnsureTask).run()
      expect(keycloakAdminFake.clientWrites).toHaveLength(1)
      expect(keycloakAdminFake.clients['client-uuid-web']?.redirectUris).toEqual(
        expect.arrayContaining(['http://jih.bookthesport.test/*', 'http://sever.bookthesport.test/*']),
      )
      expect(keycloakAdminFake.calls.filter((call) => call.txActive !== false)).toEqual([])

      // Nothing missing: read only.
      await context.get(WebHostsEnsureTask).run()
      expect(keycloakAdminFake.clientWrites).toHaveLength(1)
    })
  })
})
