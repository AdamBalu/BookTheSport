import { CentreModuleEnum } from '../../tenancy/centre-modules'
import { StoredImportFile } from '../files/import-file.store'
import { Manifest } from '../format/manifest'
import { EntityLine } from '../report/sheets'

/** What `stage` leaves on a finished batch. No person's value: ids, names of files, figures. */
export interface StageCounts {
  manifest: Manifest
  files: StoredImportFile[]
  /** Rows per file, by the format's file name. */
  rows: Record<string, number>
}

/** What `check` leaves: what `commit` compares with, and the figures for the batch's record. */
export interface CheckCounts {
  /** `commit` refuses when the schema changed since (design §8.1). */
  schemaFingerprint: string
  /** `commit` refuses when these changed since (centre modules design §12). A check older than this has none, which is a change. */
  modulesOff?: CentreModuleEnum[]
  entities: EntityLine[]
  blockerCount: number
  /** Rows, not problems: what `--accept-skips` must equal. */
  skipCount: number
  warningCount: number
  erasedCount: number
}

/** `ImportBatch.counts`, grouped by the command that wrote each part. */
export interface BatchCounts {
  stage?: StageCounts
  check?: CheckCounts
}
