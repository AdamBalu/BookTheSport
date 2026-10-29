import { Prisma } from '../../../generated/prisma'

/**
 * The columns of the unique constraint a Prisma write violated (`P2002`), or null for any other error. The driver
 * adapter reports them as `meta.driverAdapterError.cause.constraint.fields`; `meta.target` is the classic engine's.
 */
export function uniqueViolationFields(error: unknown): string[] | null {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') return null
  const adapter = error.meta?.driverAdapterError as { cause?: { constraint?: { fields?: unknown } } } | undefined
  const fields = adapter?.cause?.constraint?.fields ?? error.meta?.target
  return Array.isArray(fields) ? fields.map(String) : []
}
