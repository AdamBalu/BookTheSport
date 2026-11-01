import { Prisma } from '../../../generated/prisma'

/** SQLSTATE `serialization_failure` and `deadlock_detected`. */
const WRITE_CONFLICT_STATES: readonly unknown[] = ['40001', '40P01']

/**
 * Whether PostgreSQL ended a transaction to break a write conflict (usually a deadlock). A Prisma model call reports it
 * as `P2034`; a raw query, such as every `FOR UPDATE` lock here, as `P2010` with the SQLSTATE in
 * `meta.driverAdapterError.cause.originalCode`. Nothing was written, and doing it again may well pass.
 */
export function isWriteConflict(error: unknown): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return false
  if (error.code === 'P2034') return true
  const cause = (error.meta?.driverAdapterError as { cause?: { originalCode?: unknown } } | undefined)?.cause
  return error.code === 'P2010' && WRITE_CONFLICT_STATES.includes(cause?.originalCode)
}
