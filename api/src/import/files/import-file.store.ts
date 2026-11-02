import { Injectable } from '@nestjs/common'
import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'

import { AppConfigService } from '../../config/app-config.service'
import {
  ARCHIVE_FORMAT_VERSION,
  ArchiveInvalidError,
  ArchiveWriter,
  readArchive,
} from '../../platform/snapshots/archive'
import { FilesystemSnapshotStore } from '../../platform/snapshots/store/filesystem.driver'

/** Read in pieces, so a file of any size stays one small record at a time in memory and in the archive. */
const CHUNK_BYTES = 256 * 1024
/** Not a snapshot of a database: the field has to say something, and a snapshot restore never reads this store. */
const NO_SCHEMA = 'import-source-file'
const PDF_SIGNATURE = Buffer.from('%PDF-')

export interface ImportFileScope {
  centreId: string
  slug: string
  batchId: string
}

/** What a batch records of a stored file. The hash is of the plain file, so the handed-over export can be recognised. */
export interface StoredImportFile {
  /** As in the folder, with `billing_pdfs/` in front of a PDF. */
  name: string
  storeId: string
  sha256: string
  bytes: number
  /** It starts as a PDF does. `check` reads this, so it needn't open every file of a batch. */
  pdfSignature: boolean
}

/**
 * Data migration design §12: the encrypted copy of what a centre handed over, in `IMPORT_STORE_DIR`, one folder per batch.
 * The same AES-256-GCM archive and filesystem driver as a snapshot, a separate directory. Never the document store, and no
 * route reads it. A plain file is in the operator's working copy only.
 */
@Injectable()
export class ImportFileStore {
  constructor(private readonly config: AppConfigService) {}

  async put(scope: ImportFileScope, name: string, path: string): Promise<StoredImportFile> {
    const { encryptionKey: key, encryptionKeyId: keyId } = this.config.snapshotStore
    const storeId = randomUUID()
    const driver = this.driverOf(scope.batchId)
    const writer = new ArchiveWriter(await driver.openWrite(storeId), { key, keyId })
    const plain = createHash('sha256')
    let bytes = 0
    let head: Buffer = Buffer.alloc(0)
    try {
      const createdAt = new Date().toISOString()
      await writer.write({
        kind: 'meta',
        snapshotId: storeId,
        centreId: scope.centreId,
        schemaFingerprint: NO_SCHEMA,
        createdAt,
      })
      for await (const chunk of createReadStream(path, { highWaterMark: CHUNK_BYTES }) as AsyncIterable<Buffer>) {
        plain.update(chunk)
        if (bytes === 0) head = chunk.subarray(0, PDF_SIGNATURE.length)
        bytes += chunk.length
        await writer.write({ kind: 'document_bytes', storageKey: name, data: chunk.toString('base64') })
      }
      await writer.write({ kind: 'end', counts: { bytes } })
      const { byteSize, sha256 } = await writer.finish()
      await driver.commitWrite({
        snapshotId: storeId,
        formatVersion: ARCHIVE_FORMAT_VERSION,
        keyId,
        centreId: scope.centreId,
        slug: scope.slug,
        name,
        schemaFingerprint: NO_SCHEMA,
        counts: { bytes },
        byteSize,
        sha256,
        createdAt,
      })
    } catch (err) {
      await writer.abort()
      await driver.abortWrite(storeId)
      throw err
    }
    return { name, storeId, sha256: plain.digest('hex'), bytes, pdfSignature: head.equals(PDF_SIGNATURE) }
  }

  /**
   * The plain bytes, a piece at a time. **Authenticated only when the loop ends** (`readArchive`): a tampered file throws
   * `ArchiveInvalidError` there, so a caller holds what it read until then.
   */
  async *read(batchId: string, storeId: string): AsyncGenerator<Buffer> {
    const { encryptionKey: key, encryptionKeyId: keyId } = this.config.snapshotStore
    const file = await this.driverOf(batchId).openRead(storeId)
    let ended = false
    for await (const record of readArchive(file, { key, keyId })) {
      if (record.kind === 'document_bytes') yield Buffer.from(record.data, 'base64')
      if (record.kind === 'end') ended = true
    }
    if (!ended) throw new ArchiveInvalidError('The stored import file is truncated.')
  }

  /** Everything of one batch: the purge's way (design §12), and a `stage` that failed half way. */
  async deleteBatch(batchId: string): Promise<void> {
    await rm(this.batchDir(batchId), { recursive: true, force: true })
  }

  private driverOf(batchId: string): FilesystemSnapshotStore {
    return new FilesystemSnapshotStore(this.batchDir(batchId))
  }

  private batchDir(batchId: string): string {
    return join(resolve(this.config.importStoreDir), batchId)
  }
}
