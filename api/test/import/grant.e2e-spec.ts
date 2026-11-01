import { INestApplicationContext } from '@nestjs/common'
import { ClsService } from 'nestjs-cls'
import { randomUUID } from 'node:crypto'

import { CENTRE_IDS, seedCentres } from '../../prisma/seed/centres.seed'
import { seedIdentities } from '../../prisma/seed/identities.seed'
import { ImportCliModule } from '../../src/import/cli/import-cli.module'
import { ImportCliTask } from '../../src/import/cli/import-cli.task'
import { ImportDb } from '../../src/import/db/import-db.service'
import { ImportGrantService } from '../../src/import/grant/import-grant.service'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { createTestTaskContext } from '../create-app'
import { accountIdOf } from '../utils/auth.utils'
import { inCentre } from '../utils/centre.utils'
import { createSupportGrant, deleteSupportGrants, SupportGrantShape } from '../utils/support.utils'

const JIH = CENTRE_IDS.jih
const SEVER = CENTRE_IDS.sever
const NOT_LIVE = { code: 'GRANT_NOT_LIVE' }

/**
 * Data migration design §2.2, §17.3 (XC-20): the operator handles the raw file, so a command needs the centre admin's own
 * live support grant, and it leaves an entry in that centre's audit log, counts only.
 */
describe('The import grant', () => {
  let context: INestApplicationContext
  let db: ExtendedPrismaClient
  let grantee: string

  const inCls = <T>(fn: () => Promise<T>): Promise<T> => context.get(ClsService).run(fn)
  const assertLive = (centreId: string, grantId: string) =>
    inCls(() =>
      context.get(ImportDb).step(centreId, (tx) => context.get(ImportGrantService).assertLive(tx, centreId, grantId)),
    )
  const grantCheck = (batch: string) =>
    inCls(() => context.get(ImportCliTask).execute({ command: 'grant-check', flags: { batch } }))
  /** A batch that names the grant, as `stage` will write it. */
  const batchOf = (supportGrantId: string, centreId: string = JIH) =>
    inCentre(db, centreId, async (tx) => {
      const source = await tx.importSource.create({ data: { centreId, system: 'csv', label: randomUUID() } })
      const batch = await tx.importBatch.create({
        data: { centreId, sourceId: source.id, supportGrantId, startedByAccountId: grantee, cutoverAt: new Date() },
        select: { id: true },
      })
      return batch.id
    })
  const entries = (batchId: string) =>
    inCentre(db, JIH, (tx) =>
      tx.auditLogEntry.findMany({
        where: { centreId: JIH, entityType: 'ImportBatch', entityId: batchId },
        select: { actorKind: true, actorAccountId: true, oldValues: true, newValues: true },
      }),
    )

  beforeAll(async () => {
    ;({ context, db } = await createTestTaskContext(ImportCliModule))
    await seedCentres(db)
    await seedIdentities(db)
    grantee = await accountIdOf(db, 'test-platform-admin')
  })

  afterEach(async () => {
    jest.restoreAllMocks()
    for (const centreId of [JIH, SEVER])
      await inCentre(db, centreId, async (tx) => {
        await tx.importBatch.deleteMany({ where: { centreId } })
        await tx.importSource.deleteMany({ where: { centreId } })
      })
    await deleteSupportGrants(db)
  })

  afterAll(async () => {
    await context.close()
  })

  describe('assertLive', () => {
    it('answers a live grant with its grantee', async () => {
      const grantId = await createSupportGrant(db, 'active')
      await expect(assertLive(JIH, grantId)).resolves.toEqual({ grantId, granteeAccountId: grantee })
    })

    it.each<SupportGrantShape>(['pending', 'lapsed', 'expired', 'revoked', 'declined'])(
      'refuses a %s grant',
      async (shape) => {
        const grantId = await createSupportGrant(db, shape)
        await expect(assertLive(JIH, grantId)).rejects.toMatchObject(NOT_LIVE)
      },
    )

    it('refuses with no grant at all', async () => {
      await expect(assertLive(JIH, randomUUID())).rejects.toMatchObject(NOT_LIVE)
    })

    it('refuses an id that is no uuid, instead of a database error', async () => {
      await expect(assertLive(JIH, 'not-a-uuid')).rejects.toMatchObject(NOT_LIVE)
    })

    it("refuses another centre's grant", async () => {
      const grantId = await createSupportGrant(db, 'active', { centreId: SEVER })
      await expect(assertLive(JIH, grantId)).rejects.toMatchObject(NOT_LIVE)
    })

    it('refuses once the grantee is erased: the key is set to null', async () => {
      const grantId = await createSupportGrant(db, 'active')
      await inCentre(db, JIH, (tx) =>
        tx.supportGrant.update({ where: { id: grantId }, data: { granteeAccountId: null } }),
      )
      await expect(assertLive(JIH, grantId)).rejects.toMatchObject(NOT_LIVE)
    })
  })

  describe('grant-check', () => {
    it('writes one entry in the centre’s log: actor kind import, the grantee, counts only', async () => {
      const stdout = jest.spyOn(process.stdout, 'write').mockReturnValue(true)
      const batchId = await batchOf(await createSupportGrant(db, 'active'))

      await grantCheck(batchId)

      expect(stdout).toHaveBeenCalledWith('The grant is live.\n')
      expect(await entries(batchId)).toEqual([
        {
          actorKind: 'import',
          actorAccountId: grantee,
          oldValues: { action: null },
          newValues: { action: 'grant_check' },
        },
      ])
    })

    it('refuses a revoked grant, and writes nothing', async () => {
      const batchId = await batchOf(await createSupportGrant(db, 'revoked'))
      await expect(grantCheck(batchId)).rejects.toMatchObject(NOT_LIVE)
      expect(await entries(batchId)).toEqual([])
    })

    it.each([
      ['unknown', randomUUID()],
      ['malformed', 'not-a-uuid'],
    ])('refuses a batch id that is %s', async (_name, batchId) => {
      await expect(grantCheck(batchId)).rejects.toMatchObject({ code: 'BATCH_NOT_FOUND' })
    })
  })
})
