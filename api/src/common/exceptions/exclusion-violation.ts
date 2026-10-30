import { Prisma } from '../../../generated/prisma'

/** SQLSTATE `exclusion_violation`. */
const EXCLUSION_VIOLATION = '23P01'
const CONSTRAINT_NAME = /exclusion constraint "([^"]+)"/

interface DriverAdapterCause {
  originalCode?: unknown
  originalMessage?: unknown
}

/**
 * The name of the exclusion constraint a Prisma write violated (SQLSTATE 23P01), or null for any other error. Prisma
 * has no code of its own for it: both `pglite-prisma-adapter` and `@prisma/adapter-pg` report it as a raw database
 * error with `meta.driverAdapterError.cause.originalCode` and the constraint named only in `originalMessage`. A 23P01
 * whose message names no constraint → `''`. Services pre-check overlaps in the same transaction; this maps the race.
 */
export function exclusionViolation(error: unknown): string | null {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return null
  const cause = (error.meta?.driverAdapterError as { cause?: DriverAdapterCause } | undefined)?.cause
  if (cause?.originalCode !== EXCLUSION_VIOLATION) return null
  const message = typeof cause.originalMessage === 'string' ? cause.originalMessage : ''
  return CONSTRAINT_NAME.exec(message)?.[1] ?? ''
}
