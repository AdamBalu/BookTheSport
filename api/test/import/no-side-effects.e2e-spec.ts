import { INestApplicationContext } from '@nestjs/common'

import { seedCentres } from '../../prisma/seed/centres.seed'
import { seedIdentities } from '../../prisma/seed/identities.seed'
import { ImportCliModule } from '../../src/import/cli/import-cli.module'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { createTestTaskContext } from '../create-app'
import { keycloakAdminFake } from '../mocks/keycloak-admin.mock'
import { inCentre } from '../utils/centre.utils'
import { commitHarness, freshCentre, loadableFixture } from '../utils/import-commit.utils'

/** Data migration design §9, §17.2: a commit sends nothing, asks Keycloak nothing, creates no account, and audits in counts. */
describe('Commit: nothing gets sent', () => {
  let context: INestApplicationContext
  let db: ExtendedPrismaClient
  let harness: ReturnType<typeof commitHarness>

  beforeAll(async () => {
    ;({ context, db } = await createTestTaskContext(ImportCliModule))
    await seedCentres(db)
    await seedIdentities(db)
    harness = commitHarness(context, db)
  }, 120_000)

  afterAll(async () => {
    harness.cleanup()
    await context.close()
  })

  it('outbox empty, zero Keycloak calls, no account, and the audit entries hold counts only', async () => {
    const centre = await freshCentre(db)
    const accounts = await db.userAccount.count()
    keycloakAdminFake.reset()

    const { batchId, result } = await harness.commitFolder(centre, harness.remember(loadableFixture()))

    expect(result.steps.find(({ file }) => file === 'customers')?.inserted).toBeGreaterThan(0)
    expect(keycloakAdminFake.calls).toEqual([])
    expect(await db.userAccount.count()).toBe(accounts)
    await inCentre(db, centre.id, async (tx) => {
      expect(await tx.notificationOutbox.count({ where: { centreId: centre.id } })).toBe(0)
      const profiles = await tx.customerProfile.findMany({ where: { centreId: centre.id } })
      expect(profiles.every(({ userAccountId }) => userAccountId === null)).toBe(true)

      const entries = await tx.auditLogEntry.findMany({
        where: { centreId: centre.id, entityType: 'ImportBatch', entityId: batchId, actorKind: 'import' },
      })
      const actions = entries.map((entry) => (entry.newValues as { action?: string } | null)?.action)
      expect(actions).toEqual(
        expect.arrayContaining(['stage', 'check', 'commit', 'commit:customers', 'commit:consents']),
      )
      const held = JSON.stringify(entries.map((entry) => entry.newValues))
      expect(held).not.toContain('example.com')
      expect(held).not.toContain('Modelová')
      const committed = entries.find((entry) => (entry.newValues as { action?: string }).action === 'commit')
      expect(Object.values(committed?.newValues as object).filter((value) => typeof value !== 'number')).toEqual([
        'commit',
      ])
    })
  }, 240_000)
})
