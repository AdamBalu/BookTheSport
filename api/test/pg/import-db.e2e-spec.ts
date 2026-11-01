import { INestApplicationContext } from '@nestjs/common'
import { ClsService } from 'nestjs-cls'

import { CENTRE_IDS, seedCentres } from '../../prisma/seed/centres.seed'
import { ImportCliModule } from '../../src/import/cli/import-cli.module'
import { ImportDb, TenantTx } from '../../src/import/db/import-db.service'
import { PLATFORM_PRISMA_CLIENT } from '../../src/platform/db/platform-prisma.client'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { createTestTaskContext } from '../create-app'
import { readPgSmokeRun } from '../pg-db'

const { jih, sever } = CENTRE_IDS
const RLS_VIOLATION = /row-level security policy/

/**
 * Data-migration plan P3, M5, on a real login: `SET ROLE` is checked against the session user, which PGlite's superuser
 * hides. `ImportDb.step` itself, as the tool boots it, on the `bts_platform` login. Runs only under `npm run test:e2e:pg`.
 */
describe('ImportDb on a real login', () => {
  if (!readPgSmokeRun()) throw new Error('test/pg/ runs only under `npm run test:e2e:pg`.')

  let context: INestApplicationContext

  const step = <T>(centreId: string, fn: (tx: TenantTx) => Promise<T>): Promise<T> =>
    context.get(ClsService).run(() => context.get(ImportDb).step(centreId, fn))
  const who = (tx: Pick<TenantTx, '$queryRaw'>) =>
    tx.$queryRaw`SELECT current_user::text AS role, session_user::text AS login`

  beforeAll(async () => {
    ;({ context } = await createTestTaskContext(ImportCliModule, seedCentres))
  })

  afterAll(async () => {
    await context.close()
  })

  it('switches the bts_platform login to bts_import: current_user is bts_import', async () => {
    await expect(step(jih, who)).resolves.toEqual([{ role: 'bts_import', login: 'bts_platform' }])
  })

  it('RLS binds the step, although the login has BYPASSRLS', async () => {
    await expect(
      step(jih, (tx) => tx.customerProfile.create({ data: { centreId: sever, language: 'en' } })),
    ).rejects.toThrow(RLS_VIOLATION)
    const count = await step(jih, (tx) => tx.customerProfile.count({ where: { centreId: sever } }))
    expect(count).toBe(0)
  })

  it('the login is itself again after a commit, and after a rollback', async () => {
    const platform = context.get<ExtendedPrismaClient>(PLATFORM_PRISMA_CLIENT, { strict: false })
    await step(jih, who)
    await expect(who(platform)).resolves.toEqual([{ role: 'bts_platform', login: 'bts_platform' }])
    await expect(step(jih, () => Promise.reject(new Error('A chunk failed.')))).rejects.toThrow('A chunk failed.')
    await expect(who(platform)).resolves.toEqual([{ role: 'bts_platform', login: 'bts_platform' }])
  })

  it('the platform path stays on the login itself', async () => {
    const inside = await context.get(ClsService).run(() => context.get(ImportDb).platform(who))
    expect(inside).toEqual([{ role: 'bts_platform', login: 'bts_platform' }])
  })
})
