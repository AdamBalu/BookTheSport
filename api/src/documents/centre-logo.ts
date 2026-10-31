import sharp from 'sharp'

import { describeError } from '../common/exceptions/error-description'
import { CustomLogger } from '../logging/logger.service'
import { TenantDb } from '../tenancy/tenant-db.service'
import { DocumentBytes } from './document-bytes.service'

/** A centre's logo as pdfkit reads it. One that cannot be read leaves the name as text: the document still goes out. */
export async function centreLogoPng(
  { tenantDb, bytes, logger }: { tenantDb: TenantDb; bytes: DocumentBytes; logger: CustomLogger },
  centreId: string,
  logoDocumentId: string | null,
): Promise<Buffer | null> {
  if (logoDocumentId === null) return null
  try {
    const logo = await tenantDb.run(centreId, (tx) =>
      tx.document.findFirst({ where: { id: logoDocumentId }, select: { storageKey: true } }),
    )
    return (
      logo &&
      (await sharp(await bytes.read(logo.storageKey))
        .png()
        .toBuffer())
    )
  } catch (err: unknown) {
    logger.warn({
      message: 'A centre logo could not be read for a document',
      code: 'DOCUMENT_LOGO_UNREADABLE',
      centreId,
      error: describeError(err),
    })
    return null
  }
}
