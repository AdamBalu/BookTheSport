import { INestApplicationContext } from '@nestjs/common'
import { ClsService } from 'nestjs-cls'
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { AppConfigService } from '../../src/config/app-config.service'
import { CheckService } from '../../src/import/check/check.service'
import { CheckProblem } from '../../src/import/check/codes'
import { StageService } from '../../src/import/stage/stage.service'
import { tombstoneHash } from '../../src/import/tombstones/tombstone-hash'
import { tenantTableNames } from '../../src/platform/snapshots/catalog'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { inCentre } from './centre.utils'

const FIXTURE_DIR = resolve(__dirname, '../fixtures/import/fake-centre')
export const CANONICAL_DIR = join(FIXTURE_DIR, 'canonical')
export const DEFECTS_PATH = join(FIXTURE_DIR, 'defects.md')
export const EXPECTED_DIR = join(FIXTURE_DIR, 'expected')

/** What the import tool itself writes outside the live data: `stage` and `check` leave these, nothing else. */
const TOOL_TABLES = ['audit_log_entry', 'document', 'import_batch', 'import_source']

/** The rows of every forced-RLS table of a centre, the tool's own records apart: read from the catalog, never a list. */
export async function liveTableCounts(db: ExtendedPrismaClient, centreId: string): Promise<Record<string, number>> {
  const tables = await tenantTableNames(db)
  return inCentre(db, centreId, async (tx) => {
    const counts: Record<string, number> = {}
    for (const { name } of tables) {
      if (TOOL_TABLES.includes(name)) continue
      const [row] = await tx.$queryRawUnsafe<{ count: number }[]>(
        `SELECT count(*)::int AS count FROM "${name}" WHERE centre_id = $1::uuid`,
        centreId,
      )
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

export function changeManifest(dir: string, fields: Readonly<Record<string, unknown>>): void {
  const path = join(dir, 'manifest.json')
  const manifest = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>
  writeFileSync(path, JSON.stringify({ ...manifest, ...fields }))
}

/** A folder of the manifest and only the files given, by format name. */
export function folderOf(
  files: Readonly<Record<string, string>>,
  manifest: Readonly<Record<string, unknown>> = {},
): string {
  const dir = fixtureCopy()
  for (const name of readdirSync(dir)) {
    if (name !== 'manifest.json') rmSync(join(dir, name))
  }
  for (const [name, content] of Object.entries(files)) writeFileSync(join(dir, `${name}.csv`), content)
  changeManifest(dir, manifest)
  return dir
}

export interface StagedRow {
  file: string
  seq: number
  row_no: number
  external_id: string | null
  raw: Record<string, string>
  normalized: Record<string, unknown> | null
  target_id: string
  checksum: string | null
  plan: string | null
  problems: CheckProblem[] | null
}

/** The staged rows of a batch. The owner bypasses RLS on PGlite, so the batch id is what scopes this. */
export const stagedRows = (db: ExtendedPrismaClient, centreId: string, batchId: string): Promise<StagedRow[]> =>
  inCentre(
    db,
    centreId,
    (tx) =>
      tx.$queryRaw<StagedRow[]>`
      SELECT file, seq, row_no, external_id, raw, normalized, target_id, checksum, plan, problems
      FROM import_staging."row" WHERE batch_id = ${batchId}::uuid ORDER BY file, seq`,
  )

/** What a test needs of the tool's own module. */
export const importHarness = (context: INestApplicationContext) => {
  const inCls = <T>(fn: () => Promise<T>): Promise<T> => context.get(ClsService).run(fn)
  return {
    inCls,
    /** A test's folder is its own copy, so its manifest says the label the test stages it under. */
    stage: ({
      sourceLabel = 'fake',
      ...input
    }: {
      centreSlug: string
      grantId: string
      dir: string
      sourceLabel?: string
    }) => {
      changeManifest(input.dir, { sourceLabel })
      return inCls(() => context.get(StageService).run({ sourceLabel, ...input }))
    },
    check: (input: { batchId: string; grantId?: string; outDir: string }) =>
      inCls(() => context.get(CheckService).run(input)),
    tombstone: (centreId: string, sourceId: string, value: string) =>
      tombstoneHash(context.get(AppConfigService).importTombstoneKey, centreId, sourceId, value),
  }
}
