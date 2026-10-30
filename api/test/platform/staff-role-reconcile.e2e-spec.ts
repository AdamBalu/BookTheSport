import { INestApplication } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'

import { StaffRole } from '../../generated/prisma'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { seedIdentities, TEST_IDENTITIES, TestUsername } from '../../prisma/seed/identities.seed'
import { StaffRoleReconcileTask } from '../../src/platform/cron/staff-role-reconcile.task'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { PlatformStepStore } from '../../src/tenancy/platform-step.store'
import { createTestApp } from '../create-app'
import { keycloakAdminFake } from '../mocks/keycloak-admin.mock'
import { accountIdOf } from '../utils/auth.utils'
import { inCentre, seedTestCentres } from '../utils/centre.utils'

const HOUR_MS = 3_600_000
/** INVITATION_LIFESPAN_HOURS in test/config/.env.test. */
const LIFESPAN_HOURS = 72

describe('StaffRoleReconcileTask (ADR-0035 draft, design §10 T6)', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient

  beforeAll(async () => {
    app = await createTestApp()
    db = await seedTestCentres(app)
    await seedIdentities(db)
  })

  beforeEach(async () => {
    // The seed's memberships only (its upsert neither undeletes a row nor removes one a spec added).
    const extra = [await accountIdOf(db, 'test-platform-admin'), await accountIdOf(db, 'test-sever-admin')]
    await inCentre(db, CENTRE_IDS.jih, async (tx) => {
      await tx.staffMember.deleteMany({ where: { centreId: CENTRE_IDS.jih, userAccountId: { in: extra } } })
      await tx.staffMember.updateMany({ where: { centreId: CENTRE_IDS.jih }, data: { deletedAt: null } })
    })
    await seedIdentities(db)
    // The seed's pending invitation has a fixed date: make it current, so the specs do not depend on today's date.
    await setMember('test-invited-reception', CENTRE_IDS.jih, { invitationSentAt: hoursAgo(1), updatedAt: hoursAgo(1) })
    keycloakAdminFake.reset()
    const txHost = app.get(TransactionHost)
    const platformStep = app.get(PlatformStepStore)
    keycloakAdminFake.txProbe = () => txHost.isTransactionActive() || platformStep.isActive()
  })

  afterAll(async () => {
    await app.close()
  })

  const hoursAgo = (hours: number) => new Date(Date.now() - hours * HOUR_MS)
  const run = () => app.get(StaffRoleReconcileTask).run()
  const rolesOf = (identity: TestUsername) => keycloakAdminFake.users.get(TEST_IDENTITIES[identity].subject)?.realmRoles
  const revoked = () => [...keycloakAdminFake.revokedRoles].sort()
  const revocationOf = (identity: TestUsername) => `${TEST_IDENTITIES[identity].subject}:staff`

  async function setMember(
    identity: TestUsername,
    centreId: string,
    data: { deactivatedAt?: Date; deletedAt?: Date; invitationSentAt?: Date | null; updatedAt: Date },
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

  it('keeps staff on the seed: activated members and an invitation within the lifespan', async () => {
    await run()
    expect(keycloakAdminFake.revokedRoles).toEqual([])
    for (const identity of [
      'test-reception',
      'test-reception-refund',
      'test-centre-admin',
      'test-invited-reception',
      'test-sever-admin',
    ] as const) {
      expect({ identity, roles: rolesOf(identity) }).toEqual({ identity, roles: ['staff'] })
    }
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

  it('never touches a platform admin, even with only a deactivated membership', async () => {
    await addMember('test-platform-admin', CENTRE_IDS.jih, {
      deactivatedAt: hoursAgo(5),
      activatedAt: hoursAgo(10),
      updatedAt: hoursAgo(5),
    })
    await run()
    expect(keycloakAdminFake.revokedRoles).toEqual([])
    expect(rolesOf('test-platform-admin')).toEqual(['platform_admin'])
    // Effective roles are read, the direct mappings never: no revocation is even attempted.
    expect(keycloakAdminFake.calls.map((call) => call.operation)).not.toContain('revokeStaffRole')
  })

  it('skips an account deleted in Keycloak and an account that no longer holds staff', async () => {
    await setMember('test-reception', CENTRE_IDS.jih, { deactivatedAt: hoursAgo(2), updatedAt: hoursAgo(2) })
    await setMember('test-reception-refund', CENTRE_IDS.jih, { deactivatedAt: hoursAgo(2), updatedAt: hoursAgo(2) })
    keycloakAdminFake.users.delete(TEST_IDENTITIES['test-reception'].subject)
    const refund = keycloakAdminFake.users.get(TEST_IDENTITIES['test-reception-refund'].subject)
    if (refund) refund.realmRoles = []
    await expect(run()).resolves.toBeUndefined()
    expect(keycloakAdminFake.revokedRoles).toEqual([])
  })

  it('fails the run when Keycloak is unavailable, and revokes on the next run', async () => {
    await setMember('test-reception', CENTRE_IDS.jih, { deactivatedAt: hoursAgo(2), updatedAt: hoursAgo(2) })
    keycloakAdminFake.down = true
    await expect(run()).rejects.toThrow('1 staff role(s) could not be reconciled.')
    keycloakAdminFake.down = false
    expect(rolesOf('test-reception')).toEqual(['staff'])
    await run()
    expect(revoked()).toEqual([revocationOf('test-reception')])
  })
})
