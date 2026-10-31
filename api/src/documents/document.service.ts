import { Injectable } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'
import { createHash, randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'

import { DocumentKind, DocumentSensitivity } from '../../generated/prisma'
import { describeError } from '../common/exceptions/error-description'
import { browserFileUrl } from '../files/config'
import { CustomLogger } from '../logging/logger.service'
import { ExtendedPrismaClient } from '../prisma/prisma.client'
import { CentreContextStore } from '../tenancy/centre-context.store'
import { TenantDb } from '../tenancy/tenant-db.service'
import { ImageDocumentKind, ImagePipeline } from './image-pipeline'
import { publicImageRow } from './public-image-row'
import { DocumentStore } from './store/document-store'

type TenantTx = TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>['tx']

export interface StoreImageInput {
  centreId: string
  kind: ImageDocumentKind
  bytes: Buffer
}

export interface StoredImage {
  documentId: string
  /** Browser-facing: `/api/files/<id>` (ADR-0009). */
  url: string
  width: number
  height: number
  contentType: 'image/png' | 'image/webp'
}

/** A generated PDF: its id is the caller's, so a retry lands on the same storage key (payments design §2.13). */
export interface StorePdfInput {
  centreId: string
  id: string
  kind: DocumentKind
  sensitivity: DocumentSensitivity
  subjectProfileId: string | null
  retainUntil: Date | null
  bytes: Buffer
}

/** A public Document ready to stream: its headers come from the row, the bytes from the store. */
export interface PublicFile {
  contentType: string
  byteSize: number
  sha256: string
  stream: Readable
}

/**
 * The only user of the document store (dependency-cruiser `documents-store-private`, ADR-0025 draft). Documents are
 * immutable: a new upload is a new Document with a new id, so its URL can be cached forever.
 */
@Injectable()
export class DocumentService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly pipeline: ImagePipeline,
    private readonly store: DocumentStore,
    private readonly logger: CustomLogger,
    private readonly centres: CentreContextStore,
  ) {}

  /**
   * Re-encodes an uploaded image and stores it as a public Document. Runs outside any transaction (a
   * `@ManualTenantTransaction()` route): the file is written first, then the row in its own `TenantDb.run` step,
   * together with `link` when given (e.g. the CentrePhoto row and its audit entry), so the row and what points to it are
   * atomic. When that step fails, the file is removed again.
   */
  async storeImage(
    input: StoreImageInput,
    link?: (tx: TenantTx, image: StoredImage) => Promise<void>,
  ): Promise<StoredImage> {
    this.assertResolvedCentre(input.centreId)
    const processed = await this.pipeline.process(input.kind, input.bytes)
    const row = publicImageRow(input.centreId, randomUUID(), input.kind, processed)
    const image: StoredImage = {
      documentId: row.id,
      url: browserFileUrl(row.id),
      width: processed.width,
      height: processed.height,
      contentType: processed.contentType,
    }
    await this.store.put(row.storageKey, processed.bytes)
    try {
      await this.tenantDb.run(input.centreId, async (tx) => {
        await tx.document.create({ data: row })
        await link?.(tx, image)
      })
    } catch (err) {
      await this.removeFile(row.storageKey)
      throw err
    }
    return image
  }

  /**
   * Stores a generated PDF outside any transaction, then its row in one `TenantDb.run` step with `link`, which says
   * what points to it. The key is deterministic, so a retry overwrites its own file. Nothing removes the file when the
   * step fails: another run may have committed the row.
   */
  async storePdf(input: StorePdfInput, link: (tx: TenantTx) => Promise<void>): Promise<void> {
    this.assertResolvedCentre(input.centreId)
    const { bytes, ...fields } = input
    const storageKey = `${input.centreId}/${input.id}.pdf`
    await this.store.put(storageKey, bytes)
    await this.tenantDb.run(input.centreId, async (tx) => {
      await tx.document.createMany({
        data: [
          {
            ...fields,
            storageKey,
            contentType: 'application/pdf',
            byteSize: bytes.length,
            sha256: createHash('sha256').update(bytes).digest('hex'),
          },
        ],
        skipDuplicates: true,
      })
      await link(tx)
    })
  }

  /**
   * A public Document of this centre, or null: another centre's id is invisible (RLS) and anything not public is never
   * served. The row is read in its own `TenantDb.run`; the bytes stream after it, outside any transaction.
   */
  async openPublic(centreId: string, documentId: string): Promise<PublicFile | null> {
    this.assertResolvedCentre(centreId)
    const document = await this.tenantDb.run(centreId, (tx) =>
      tx.document.findFirst({
        where: { id: documentId, sensitivity: DocumentSensitivity.public, deletedAt: null },
        select: { storageKey: true, contentType: true, byteSize: true, sha256: true },
      }),
    )
    if (!document) return null
    const stream = await this.store.open(document.storageKey)
    return { contentType: document.contentType, byteSize: document.byteSize, sha256: document.sha256, stream }
  }

  /**
   * Deletes a Document row inside the caller's tenant transaction (whatever pointed to it must be unlinked first) and
   * answers its storage key: the caller removes the file with `removeFiles` after the commit, never before.
   */
  async deleteDocument(tx: TenantTx, documentId: string): Promise<string> {
    const { storageKey } = await tx.document.delete({ where: { id: documentId }, select: { storageKey: true } })
    return storageKey
  }

  /** After the commit that deleted their rows (design §3): best effort, each failure logged. */
  async removeFiles(storageKeys: readonly string[]): Promise<void> {
    for (const storageKey of storageKeys) await this.removeFile(storageKey)
  }

  /**
   * Inside a request the centre is the one it resolved to, never another (review finding 9): a caller passing a
   * different id is a bug. Outside a request (seed, jobs) no centre is resolved and the explicit id stands.
   */
  private assertResolvedCentre(centreId: string): void {
    const resolved = this.centres.get()
    if (resolved && resolved.id !== centreId) throw new Error('The document centre is not the resolved centre.')
  }

  /** Best effort: a file left behind is only wasted space, never served (no row points to it). */
  private async removeFile(storageKey: string): Promise<void> {
    try {
      await this.store.delete(storageKey)
    } catch (err) {
      this.logger.warn({
        message: 'A stored file could not be removed.',
        code: 'DOCUMENT_FILE_NOT_REMOVED',
        storageKey,
        error: describeError(err),
      })
    }
  }
}
