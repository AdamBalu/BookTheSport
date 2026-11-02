import { TenantTx } from '../db/import-db.service'
import { ImportCurrency } from '../format/format.types'
import { Manifest } from '../format/manifest'

/** One batch's constants, for every chunk of every step. No person's value. */
export interface StepContext {
  batchId: string
  centreId: string
  sourceId: string
  cutoverAt: Date
  manifest: Manifest
  defaultLanguage: 'cs' | 'en'
  currency: ImportCurrency
}

/** What a chunk really wrote, from the statements' own row counts: a re-run with nothing to do answers all zero. */
export interface StepCounts {
  inserted: number
  updated: number
  refs: number
}

/** Design §8.4: every difference must be 0. `verify` reads these (I13). */
export interface ReconciliationLine {
  file: string
  source: number
  skipped: number
  expected: number
  found: number
  difference: number
}

/** Design §7.7: the same pattern as `PROFILE_MERGE_STEPS`. Check logic stays in `check`'s passes. */
export interface ImportStep {
  /** The `import_staging.row` entity type of the file's rows, which isn't always a value of `ImportEntityType`. */
  entityType: string
  file: string
  /**
   * The whole file in one chunk, for a file whose id spans rows (design §3.3): half a court or half a price list must never
   * be what a chunk commits. These are configuration files of a few hundred rows.
   */
  wholeFile?: boolean
  /** Once per run, in a transaction of its own, before the step's first chunk (plan P8). What it wrote counts as the step's. */
  prepare?(tx: TenantTx, ctx: StepContext): Promise<StepCounts>
  commit(tx: TenantTx, ctx: StepContext, fromSeq: number, toSeq: number): Promise<StepCounts>
  verify(tx: TenantTx, ctx: StepContext): Promise<ReconciliationLine[]>
}
