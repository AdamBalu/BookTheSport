import { createHash } from 'node:crypto'

import { DocumentSensitivity, Prisma } from '../../generated/prisma'
import { ImageDocumentKind, ProcessedImage } from './image-pipeline'

/**
 * The Document row of a re-encoded public image, stored under `<centreId>/<documentId>.<ext>` (the
 * `document_storage_key_format` CHECK). Shared by `DocumentService` and the seed, which writes through the same driver.
 */
export function publicImageRow(
  centreId: string,
  documentId: string,
  kind: ImageDocumentKind,
  image: ProcessedImage,
): Prisma.DocumentUncheckedCreateInput & { id: string; storageKey: string } {
  return {
    id: documentId,
    centreId,
    kind,
    sensitivity: DocumentSensitivity.public,
    storageKey: `${centreId}/${documentId}.${image.extension}`,
    contentType: image.contentType,
    byteSize: image.bytes.length,
    sha256: createHash('sha256').update(image.bytes).digest('hex'),
    imageWidth: image.width,
    imageHeight: image.height,
  }
}
