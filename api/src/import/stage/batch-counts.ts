import { StoredImportFile } from '../files/import-file.store'
import { Manifest } from '../format/manifest'

/** What `stage` leaves on a finished batch. No person's value: ids, names of files, figures. */
export interface StageCounts {
  manifest: Manifest
  files: StoredImportFile[]
  /** Rows per file, by the format's file name. */
  rows: Record<string, number>
}

/** `ImportBatch.counts`, grouped by the command that wrote each part. */
export interface BatchCounts {
  stage?: StageCounts
}
