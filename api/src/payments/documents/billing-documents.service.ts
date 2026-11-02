import { HttpStatus, Injectable, NotFoundException, StreamableFile } from '@nestjs/common'

import { DocumentSensitivity, Prisma } from '../../../generated/prisma'
import { PersonalDataAccessService } from '../../audit/personal-data-access.service'
import { AuthenticatedUser } from '../../auth/authentication/jwt.types'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { LIVE_PROFILE } from '../../customer/live-profile'
import { mergedProfileIds } from '../../customer/merged-profiles'
import { DocumentBytes } from '../../documents/document-bytes.service'
import { CustomLogger } from '../../logging/logger.service'
import { CentreContextStore } from '../../tenancy/centre-context.store'
import { TenantDb } from '../../tenancy/tenant-db.service'
import { BillingDocumentsRenderStep } from './billing-documents-render.step'
import { documentFileName } from './document-file-name'

const PDF_TYPE = 'application/pdf'

const notFound = () => new NotFoundException('This document was not found.')

const renderFailed = () =>
  new AppException(
    HttpStatus.SERVICE_UNAVAILABLE,
    ErrorCodeEnum.DOCUMENT_RENDER_FAILED,
    'This document could not be prepared. Try again.',
  )

type TenantTx = Parameters<Parameters<TenantDb['run']>[1]>[0]

interface DocumentRow {
  id: string
  number: string
  renderedAt: Date | null
  /** Its file names someone: a buyer here, the customer on a document brought over from an old system. */
  personal: boolean
  subjectProfileId: string | null
  storageKey: string | null
}

/**
 * Payments design §2.13: the two PDF downloads. `@ManualTenantTransaction()`: the row in one step, then the bytes outside
 * any transaction. A document is its customer's by its subject, through its payment or through its refund's order, since
 * a receipt names no subject; a merged duplicate's documents are the survivor's. Anything else is 404, before anything
 * is rendered. One not rendered yet is rendered there and then: its number and contents were fixed when it was issued,
 * so this is the same PDF sooner.
 */
@Injectable()
export class BillingDocumentsService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly bytes: DocumentBytes,
    private readonly centres: CentreContextStore,
    private readonly dataAccess: PersonalDataAccessService,
    private readonly render: BillingDocumentsRenderStep,
    private readonly logger: CustomLogger,
  ) {}

  async downloadOwn(user: AuthenticatedUser, id: string): Promise<StreamableFile> {
    const row = await this.tenantDb.run(this.centreId(), async (tx) => {
      const profile = await tx.customerProfile.findFirst({
        where: { userAccount: { keycloakSubject: user.id }, ...LIVE_PROFILE },
        select: { id: true },
      })
      if (!profile) throw notFound()
      const profileIds = { in: [profile.id, ...(await mergedProfileIds(tx, profile.id))] }
      const owned: Prisma.BillingDocumentWhereInput = {
        id,
        OR: [
          { subjectProfileId: profileIds },
          { payment: { customerProfileId: profileIds } },
          { refund: { order: { customerProfileId: profileIds } } },
        ],
      }
      return this.readRow(tx, owned)
    })
    return this.deliver(row)
  }

  /** XC-16: a download of a document naming someone leaves a line in the access log; a receipt names nobody. */
  async downloadForStaff(id: string): Promise<StreamableFile> {
    const row = await this.tenantDb.run(this.centreId(), (tx) => this.readRow(tx, { id }))
    return this.deliver(row, async (tx, { personal, subjectProfileId }) => {
      if (personal && subjectProfileId !== null) await this.dataAccess.recordDocumentDownload(tx, subjectProfileId)
    })
  }

  /** The caller has already said the row is theirs. `onServed` writes in the read that has the file. */
  private async deliver(
    { id, renderedAt }: DocumentRow,
    onServed?: (tx: TenantTx, row: DocumentRow) => Promise<void>,
  ): Promise<StreamableFile> {
    if (renderedAt === null) await this.renderNow(id)
    const { number, storageKey } = await this.tenantDb.run(this.centreId(), async (tx) => {
      const read = await this.readRow(tx, { id })
      if (read.storageKey === null) {
        // Past its retention the PDF is gone and the number stays (§2.13): nothing is left to download.
        if (read.renderedAt !== null) throw notFound()
        throw renderFailed()
      }
      await onServed?.(tx, read)
      return { number: read.number, storageKey: read.storageKey }
    })
    return this.fileOf({ number, storageKey })
  }

  /** A failure may be a race lost: `deliver`'s read finds the winner's file, and answers an error only when there is none. */
  private async renderNow(id: string): Promise<void> {
    const centreId = this.centreId()
    try {
      await this.render.renderNow(centreId, id)
    } catch (err: unknown) {
      this.logger.error({
        message: 'A billing document could not be rendered on request',
        code: 'BILLING_DOCUMENT_RENDER_FAILED',
        centreId,
        billingDocumentId: id,
        reason: err instanceof Error ? err.name : 'unknown',
      })
    }
  }

  private async readRow(tx: TenantTx, where: Prisma.BillingDocumentWhereInput): Promise<DocumentRow> {
    const row = await tx.billingDocument.findFirst({
      where,
      select: {
        id: true,
        number: true,
        renderedAt: true,
        subjectProfileId: true,
        document: { select: { storageKey: true, sensitivity: true } },
      },
    })
    if (!row) throw notFound()
    return {
      id: row.id,
      number: row.number,
      renderedAt: row.renderedAt,
      personal: row.document?.sensitivity === DocumentSensitivity.personal,
      subjectProfileId: row.subjectProfileId,
      storageKey: row.document?.storageKey ?? null,
    }
  }

  private async fileOf({ number, storageKey }: { number: string; storageKey: string }): Promise<StreamableFile> {
    return new StreamableFile(await this.bytes.read(storageKey), {
      type: PDF_TYPE,
      disposition: `attachment; filename="${documentFileName(number)}"`,
    })
  }

  private centreId(): string {
    const centre = this.centres.get()
    if (!centre) throw new Error('A document download ran without a resolved centre.')
    return centre.id
  }
}
