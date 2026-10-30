import { exclusionViolation } from '../../common/exceptions/exclusion-violation'

/**
 * Rethrows a write's exclusion violation as the model's overlap conflict, anything else unchanged. A 23P01 arrives as
 * Prisma `P2039` on both adapters, which the global filter does not map (T1 note), so the service that wrote the row
 * maps it by model; the constraint's name only cross-checks it: a server with localised `lc_messages` names no
 * constraint (`''`) and still maps, another constraint's name is not this overlap and stays an internal error.
 */
export function rethrowOverlap(error: unknown, constraint: string, overlap: () => Error): never {
  const violated = exclusionViolation(error)
  if (violated !== null && (violated === '' || violated === constraint)) throw overlap()
  throw error
}
