import { INestApplicationContext } from '@nestjs/common'
import { ClsService } from 'nestjs-cls'
import { randomUUID } from 'node:crypto'

import { GroupJoinRule, GroupValidityKind } from '../../generated/prisma'
import { CENTRE_IDS, seedCentres } from '../../prisma/seed/centres.seed'
import { seedIdentities } from '../../prisma/seed/identities.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { AppConfigService } from '../../src/config/app-config.service'
import { ImportCliModule } from '../../src/import/cli/import-cli.module'
import { ImportDb, TenantTx } from '../../src/import/db/import-db.service'
import { PLATFORM_PRISMA_CLIENT } from '../../src/platform/db/platform-prisma.client'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { createTestTaskContext } from '../create-app'
import { inCentre } from '../utils/centre.utils'

const JIH = CENTRE_IDS.jih
const SEVER = CENTRE_IDS.sever
const RLS_VIOLATION = /row-level security policy/
const CHECKSUM = 'a'.repeat(64)

/**
 * Data migration design §4, §17.3: a step runs as `bts_import` with one centre set, so forced RLS refuses a row of another
 * centre even when the SQL is wrong. Each table kind is written twice, wrong centre and right centre, so the refusal can't
 * be a missing grant or a bad row. Only test/pg/import-db.e2e-spec.ts proves the role switch on a real login.
 */
describe('ImportDb tenancy', () => {
  let context: INestApplicationContext
  let db: ExtendedPrismaClient
  let batch: { id: string; sourceId: string }

  const step = <T>(centreId: string, fn: (tx: TenantTx) => Promise<T>): Promise<T> =>
    context.get(ClsService).run(() => context.get(ImportDb).step(centreId, fn))

  /** One writer per kind of table the tool writes. `centreId` is the row's, whatever the step's centre is. */
  const WRITERS: [string, (tx: TenantTx, centreId: string) => Promise<unknown>][] = [
    [
      'configuration (customer_group)',
      (tx, centreId) =>
        tx.customerGroup.create({
          data: {
            centreId,
            name: randomUUID(),
            sortOrder: 2,
            joinRule: GroupJoinRule.desk_verified,
            validityKind: GroupValidityKind.document,
          },
        }),
    ],
    ['people (customer_profile)', (tx, centreId) => tx.customerProfile.create({ data: { centreId, language: 'cs' } })],
    [
      'import tables (import_external_ref)',
      (tx, centreId) => tx.$executeRaw`
        INSERT INTO import_external_ref
          (centre_id, source_id, last_batch_id, entity_type, external_id, entity_id, checksum, updated_at)
        VALUES (${centreId}::uuid, ${batch.sourceId}::uuid, ${batch.id}::uuid, 'customer_profile', ${randomUUID()},
                ${PEOPLE_IDS.jihCustomer}, ${CHECKSUM}, now())`,
    ],
    [
      'the past (imported_payment)',
      (tx, centreId) => tx.$executeRaw`
        INSERT INTO imported_payment
          (id, centre_id, customer_profile_id, import_batch_id, paid_at, amount_minor, currency, updated_at)
        VALUES (${randomUUID()}::uuid, ${centreId}::uuid, ${PEOPLE_IDS.jihCustomer}::uuid, ${batch.id}::uuid, now(), 5000,
                'CZK', now())`,
    ],
  ]

  beforeAll(async () => {
    ;({ context, db } = await createTestTaskContext(ImportCliModule))
    await seedCentres(db)
    await seedIdentities(db)
    batch = await inCentre(db, JIH, async (tx) => {
      const source = await tx.importSource.create({ data: { centreId: JIH, system: 'csv', label: 'tenancy' } })
      const grant = await tx.supportGrant.create({ data: { centreId: JIH, reason: 'tenancy spec' } })
      const row = await tx.importBatch.create({
        data: { centreId: JIH, sourceId: source.id, supportGrantId: grant.id, cutoverAt: new Date() },
      })
      return { id: row.id, sourceId: source.id }
    })
  })

  afterAll(async () => {
    await context.close()
  })

  describe('a row of another centre is refused by RLS', () => {
    it.each(WRITERS)('%s', async (_kind, write) => {
      await expect(step(JIH, (tx) => write(tx, SEVER))).rejects.toThrow(RLS_VIOLATION)
    })

    it.each(WRITERS)(
      '%s: the same write for this centre passes, so the refusal is the policy',
      async (_kind, write) => {
        await expect(step(JIH, (tx) => write(tx, JIH))).resolves.toBeDefined()
      },
    )

    it('a staged row of another centre can be neither read nor updated', async () => {
      await db.$executeRaw`
        INSERT INTO import_staging.row (batch_id, centre_id, entity_type, seq, file, row_no, raw)
        VALUES (${batch.id}::uuid, ${SEVER}::uuid, 'customer_profile', 1, 'customers', 1, '{"name":"x"}'::jsonb)`
      const updated = await step(
        JIH,
        (tx) => tx.$executeRaw`UPDATE import_staging.row SET plan = 'skip' WHERE centre_id = ${SEVER}::uuid`,
      )
      expect(updated).toBe(0)
      const read = await step(
        JIH,
        (tx) => tx.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM import_staging.row`,
      )
      expect(read).toEqual([{ n: 0 }])
    })

    it("another centre's rows don't read at all", async () => {
      const count = await step(JIH, (tx) => tx.customerProfile.count({ where: { centreId: SEVER } }))
      expect(count).toBe(0)
    })
  })

  describe('the step', () => {
    const settings = (tx: Pick<TenantTx, '$queryRaw'>) =>
      tx.$queryRaw<{ role: string; centre: string; timeout: string; restore: string | null }[]>`
        SELECT current_user::text AS role,
               current_setting('app.centre_id', true) AS centre,
               current_setting('statement_timeout') AS timeout,
               current_setting('app.platform_restore', true) AS restore`

    it('runs as bts_import, with the centre and the statement timeout, and never the restore switch', async () => {
      const [inside] = await step(JIH, settings)
      expect(inside?.role).toBe('bts_import')
      expect(inside?.centre).toBe(JIH)
      expect(inside?.timeout).toBe(context.get(AppConfigService).dataJobLimits.statementTimeout)
      expect(inside?.restore ?? '').toBe('')
    })

    it('a step never leaves bts_import set after commit', async () => {
      const platform = context.get<ExtendedPrismaClient>(PLATFORM_PRISMA_CLIENT, { strict: false })
      await step(JIH, settings)
      const [after] = await settings(platform)
      expect(after?.role).not.toBe('bts_import')
      expect(after?.centre ?? '').toBe('')
    })

    it('nor after a rollback', async () => {
      const platform = context.get<ExtendedPrismaClient>(PLATFORM_PRISMA_CLIENT, { strict: false })
      await expect(step(JIH, () => Promise.reject(new Error('A chunk failed.')))).rejects.toThrow('A chunk failed.')
      const [after] = await settings(platform)
      expect(after?.role).not.toBe('bts_import')
      expect(after?.centre ?? '').toBe('')
    })
  })
})
