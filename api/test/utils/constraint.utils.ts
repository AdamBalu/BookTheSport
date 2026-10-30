import { Prisma } from '../../generated/prisma'
import { exclusionViolation } from '../../src/common/exceptions/exclusion-violation'
import { uniqueViolationFields } from '../../src/common/exceptions/unique-violation'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { asApp, inCentre, OwnerTx } from './centre.utils'

type Write = (tx: OwnerTx) => Promise<unknown>

interface DriverAdapterCause {
  originalMessage?: unknown
  constraint?: { index?: unknown }
}

/**
 * Assertions of a constraints spec: each write runs as the owner inside `centreId` (FORCE RLS applies to the owner
 * too) and must fail by the named constraint, as the services map it.
 */
export function constraintAssertions(db: () => ExtendedPrismaClient, centreId: string) {
  const run = (write: Write) => inCentre(db(), centreId, write)
  const failure = (write: Write) => run(write).catch((err: unknown) => err)
  return {
    /** The write fails, naming `constraint` (CHECK: SQLSTATE 23514). */
    expectRejected: (write: Write, constraint: string) =>
      expect(run(write)).rejects.toThrow(`constraint "${constraint}"`),

    /**
     * The write fails with P2002, and `uniqueViolationFields` names at least the index's plain columns: an index on an
     * expression such as `lower(name)` has no column for it, and the adapters disagree on it. With `index`, the driver
     * adapter's cause names that index too (its `originalMessage`, or the pg adapter's `constraint.index`).
     */
    expectUniqueViolation: async (write: Write, columns: string[], index?: string) => {
      const error = await failure(write)
      expect(error).toBeInstanceOf(Prisma.PrismaClientKnownRequestError)
      const known = error as Prisma.PrismaClientKnownRequestError
      expect(known.code).toBe('P2002')
      expect(uniqueViolationFields(error)).toEqual(expect.arrayContaining(columns))
      if (index === undefined) return
      const cause = (known.meta?.driverAdapterError as { cause?: DriverAdapterCause } | undefined)?.cause
      const named = [cause?.originalMessage, cause?.constraint?.index].some(
        (text) => typeof text === 'string' && (text === index || text.includes(`"${index}"`)),
      )
      expect({ index, named }).toEqual({ index, named: true })
    },

    /** The write fails with SQLSTATE 23P01, and `exclusionViolation` names the constraint. */
    expectExclusion: async (write: Write, constraint: string) => {
      expect(exclusionViolation(await failure(write))).toBe(constraint)
    },
  }
}

/** `bts_app` sees no row of `tables` without a centre, and some rows, all its own, with `centreId` set. */
export async function expectTenantIsolation(db: ExtendedPrismaClient, centreId: string, tables: readonly string[]) {
  const count = (tx: OwnerTx, table: string) =>
    tx.$queryRawUnsafe<{ n: number; others: number }[]>(
      `SELECT count(*)::int AS n, count(*) FILTER (WHERE centre_id <> $1::uuid)::int AS others FROM ${table}`,
      centreId,
    )
  for (const table of tables) {
    const [none] = await asApp(db, null, (tx) => count(tx, table))
    const [own] = await asApp(db, centreId, (tx) => count(tx, table))
    expect({ table, none: none?.n, others: own?.others, some: (own?.n ?? 0) > 0 }).toEqual({
      table,
      none: 0,
      others: 0,
      some: true,
    })
  }
}
