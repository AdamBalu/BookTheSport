import { INestApplication } from '@nestjs/common'

import { ExtendedPrismaClient, PRISMA_CLIENT } from '../../src/prisma/prisma.client'
import { createTestApp } from '../create-app'
import { OwnerTx } from '../utils/centre.utils'

const RUNTIME_ROLES = ['bts_app', 'bts_platform'] as const

interface Privileges {
  sel: boolean
  ins: boolean
  upd: boolean
  del: boolean
}

/**
 * Review finding 4 of the centre look (ADR-0025 / ADR-0028 drafts): Documents are immutable and the audit log is
 * append-only for every runtime role, the platform role (BYPASSRLS) included, not only for the tenant role.
 */
describe('runtime role privileges on document and audit_log_entry', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient

  beforeAll(async () => {
    app = await createTestApp()
    db = app.get<ExtendedPrismaClient>(PRISMA_CLIENT)
  })

  afterAll(async () => {
    await app.close()
  })

  const privilegesOf = async (role: string, table: string): Promise<Privileges | undefined> => {
    const [privileges] = await db.$queryRaw<Privileges[]>`
      SELECT has_table_privilege(${role}, ${table}, 'SELECT') AS sel,
             has_table_privilege(${role}, ${table}, 'INSERT') AS ins,
             has_table_privilege(${role}, ${table}, 'UPDATE') AS upd,
             has_table_privilege(${role}, ${table}, 'DELETE') AS del`
    return privileges
  }

  it.each(RUNTIME_ROLES)('%s may read, insert and delete Documents, never update them', async (role) => {
    expect(await privilegesOf(role, 'document')).toEqual({ sel: true, ins: true, upd: false, del: true })
  })

  it.each(RUNTIME_ROLES)('%s may read and append audit entries, never update or delete them', async (role) => {
    expect(await privilegesOf(role, 'audit_log_entry')).toEqual({ sel: true, ins: true, upd: false, del: false })
  })

  it('the platform role is refused an UPDATE of a Document and a DELETE of an audit entry by the database', async () => {
    const asPlatform = (statement: (tx: OwnerTx) => Promise<number>) =>
      db.$transaction(async (tx) => {
        await tx.$executeRaw`SET LOCAL ROLE bts_platform`
        return statement(tx)
      })
    await expect(asPlatform((tx) => tx.$executeRaw`UPDATE document SET byte_size = 2`)).rejects.toThrow(
      /permission denied/,
    )
    await expect(asPlatform((tx) => tx.$executeRaw`DELETE FROM audit_log_entry`)).rejects.toThrow(/permission denied/)
  })
})
