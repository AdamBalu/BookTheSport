import { INestApplication } from '@nestjs/common'

import { Prisma } from '../../generated/prisma'
import { uniqueViolationFields } from '../../src/common/exceptions/unique-violation'
import { createTestApp } from '../create-app'

function p2002(meta: Record<string, unknown>): Prisma.PrismaClientKnownRequestError {
  return new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
    code: 'P2002',
    clientVersion: Prisma.prismaVersion.client,
    meta,
  })
}

/** `pglite-prisma-adapter`: the columns, parsed from the error detail. */
const pgliteShape = (fields: string[]) =>
  p2002({
    modelName: 'Centre',
    driverAdapterError: {
      name: 'DriverAdapterError',
      cause: { originalCode: '23505', kind: 'UniqueConstraintViolation', constraint: { fields } },
    },
  })

/** `@prisma/adapter-pg`, as observed on the dev PostgreSQL: only the index name, no columns. */
const pgAdapterShape = (index: string, table: string) =>
  p2002({
    modelName: 'Centre',
    driverAdapterError: {
      name: 'DriverAdapterError',
      cause: {
        originalCode: '23505',
        originalMessage: `duplicate key value violates unique constraint "${index}"`,
        kind: 'UniqueConstraintViolation',
        constraint: { index },
        table,
      },
    },
  })

describe('uniqueViolationFields (PLT-1)', () => {
  let app: INestApplication

  // The boot loads the unique-index catalog (PrismaModule.onModuleInit) from the migrated PGlite database.
  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app.close()
  })

  it('returns null for anything but a P2002', () => {
    expect(uniqueViolationFields(new Error('boom'))).toBeNull()
    expect(
      uniqueViolationFields(
        new Prisma.PrismaClientKnownRequestError('Not found', { code: 'P2025', clientVersion: 'x', meta: {} }),
      ),
    ).toBeNull()
  })

  it('reads the columns of the PGlite adapter shape', () => {
    expect(uniqueViolationFields(pgliteShape(['slug']))).toEqual(['slug'])
    expect(uniqueViolationFields(pgliteShape(['centre_id', 'email_normalized']))).toEqual([
      'centre_id',
      'email_normalized',
    ])
  })

  it('reads meta.target of the classic engine shape', () => {
    expect(uniqueViolationFields(p2002({ target: ['custom_domain'] }))).toEqual(['custom_domain'])
  })

  it('resolves the index name of the pg adapter shape through the catalog', () => {
    expect(uniqueViolationFields(pgAdapterShape('centre_slug_key', 'centre'))).toEqual(['slug'])
    expect(uniqueViolationFields(pgAdapterShape('centre_custom_domain_key', 'centre'))).toEqual(['custom_domain'])
    expect(uniqueViolationFields(pgAdapterShape('customer_person_centre_id_id_key', 'customer_person'))).toEqual([
      'centre_id',
      'id',
    ])
  })

  it('resolves a hand-SQL partial unique index of the pg adapter shape', () => {
    // customers T1 replaced customer_profile_centre_id_email_normalized_key with this partial unique.
    expect(uniqueViolationFields(pgAdapterShape('customer_profile_email_live', 'customer_profile'))).toEqual([
      'centre_id',
      'email_normalized',
    ])
    expect(
      uniqueViolationFields(pgAdapterShape('platform_centre_restore_one_running', 'platform_centre_restore')),
    ).toEqual(['centre_id'])
    expect(
      uniqueViolationFields(pgAdapterShape('platform_centre_snapshot_one_running', 'platform_centre_snapshot')),
    ).toEqual(['centre_id'])
  })

  it('returns no columns for an unknown index', () => {
    expect(uniqueViolationFields(pgAdapterShape('no_such_index', 'centre'))).toEqual([])
  })
})
