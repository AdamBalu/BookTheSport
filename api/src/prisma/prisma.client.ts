import { PrismaPg } from '@prisma/adapter-pg'

import { Prisma, PrismaClient } from '../../generated/prisma'
import { softDeleteExtension } from './soft-delete.extension'

export const PRISMA_CLIENT = Symbol('PRISMA_CLIENT')

/**
 * `adapter` is used by the PGlite e2e harness; production passes only `url`.
 *
 * Deviation from the brief (Prisma 7): the generated client no longer accepts
 * `datasources: { db: { url } }` — a driver adapter is now required for any direct
 * (non-Accelerate) connection. `url` is therefore wrapped in a `@prisma/adapter-pg`
 * (node-postgres) adapter internally; an explicit `adapter` (e.g. PGlite in tests)
 * still takes precedence. The option type is `Prisma.PrismaClientOptions['adapter']`
 * (the adapter interface exported by the generated client), per the brief's fallback
 * guidance for when the conditional-type extraction doesn't fit the installed typings.
 */
export function createPrismaClient(opts?: { url?: string; adapter?: Prisma.PrismaClientOptions['adapter'] }) {
  const adapter = opts?.adapter ?? (opts?.url ? new PrismaPg({ connectionString: opts.url }) : undefined)
  const base = adapter ? new PrismaClient({ adapter }) : new PrismaClient()
  return base.$extends(softDeleteExtension)
}

export type ExtendedPrismaClient = ReturnType<typeof createPrismaClient>
