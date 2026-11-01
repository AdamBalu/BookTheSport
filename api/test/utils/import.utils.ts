import { cpSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { tenantTableNames } from '../../src/platform/snapshots/catalog'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { inCentre } from './centre.utils'

const FIXTURE_DIR = resolve(__dirname, '../fixtures/import/fake-centre')
export const CANONICAL_DIR = join(FIXTURE_DIR, 'canonical')

/** What the import tool itself writes outside the live data: `stage` and `check` leave these, nothing else. */
const TOOL_TABLES = ['audit_log_entry', 'document', 'import_batch', 'import_source']

/** The rows of every forced-RLS table of a centre, the tool's own records apart: read from the catalog, never a list. */
export async function liveTableCounts(db: ExtendedPrismaClient, centreId: string): Promise<Record<string, number>> {
  const tables = await tenantTableNames(db)
  return inCentre(db, centreId, async (tx) => {
    const counts: Record<string, number> = {}
    for (const { name } of tables) {
      if (TOOL_TABLES.includes(name)) continue
      const [row] = await tx.$queryRawUnsafe<{ count: number }[]>(`SELECT count(*)::int AS count FROM "${name}"`)
      counts[name] = row?.count ?? 0
    }
    return counts
  })
}

/** A private copy of the fixture's canonical folder for a test to change. Remove it with `removeFolder`. */
export function fixtureCopy(): string {
  const dir = mkdtempSync(join(tmpdir(), 'bts-canonical-'))
  cpSync(CANONICAL_DIR, dir, { recursive: true })
  return dir
}

export function removeFolder(dir: string): void {
  rmSync(dir, { recursive: true, force: true })
}
