import { Injectable } from '@nestjs/common'
import { createHash } from 'node:crypto'

import { DocumentBytes } from '../../documents/document-bytes.service'
import { STAGING } from '../check/cross-row.sql'
import { ImportDb } from '../db/import-db.service'
import { ChunkFile } from '../steps/step.types'
import { ImportFileStore } from './import-file.store'

/**
 * Design §3.3 stage F: the PDFs of `billing_documents`, from the encrypted store into the document store. Keyed by the row's
 * own id, as a rendered document is (`DocumentService.storePdf`), so a resume lands on the same file. A file with no row yet is
 * harmless until a revert, which removes it: nothing else would ever read or delete it.
 */
@Injectable()
export class ImportedPdfs {
  constructor(
    private readonly store: ImportFileStore,
    private readonly bytes: DocumentBytes,
    private readonly db: ImportDb,
  ) {}

  /** One at a time, each held whole until the store's tag verified it (`ImportFileStore.read`): the check bounded their size. */
  async copy(batchId: string, files: readonly ChunkFile[]): Promise<void> {
    for (const { storeId, storageKey, sha256 } of files) {
      const parts: Buffer[] = []
      for await (const part of this.store.read(batchId, storeId)) parts.push(part)
      const whole = Buffer.concat(parts)
      if (createHash('sha256').update(whole).digest('hex') !== sha256) {
        throw new Error('A stored import file is not the one the check read.')
      }
      await this.bytes.write(storageKey, whole)
    }
  }

  /** After a restore: the files of this batch's rows that no `Document` names, which a run stopped between file and row left. */
  async removeUnnamed(centreId: string, batchId: string): Promise<void> {
    const rows = await this.db.step(centreId, (tx) =>
      tx.$queryRawUnsafe<{ storage_key: string }[]>(
        `SELECT r.centre_id::text || '/' || r.target_id::text || '.pdf' AS storage_key FROM ${STAGING} r
         WHERE r.batch_id = $1::uuid AND r.file = 'billing_documents' AND r.plan = 'create'
           AND r.normalized->>'_pdf_store_id' IS NOT NULL
           AND NOT EXISTS (SELECT 1 FROM document d WHERE d.id = r.target_id)`,
        batchId,
      ),
    )
    for (const { storage_key: storageKey } of rows) await this.bytes.delete(storageKey)
  }
}
