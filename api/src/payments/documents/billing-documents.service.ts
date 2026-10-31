import { HttpStatus, Injectable, NotFoundException, StreamableFile } from '@nestjs/common'

import { Prisma } from '../../../generated/prisma'
import { PersonalDataAccessService } from '../../audit/personal-data-access.service'
import { AuthenticatedUser } from '../../auth/authentication/jwt.types'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { LIVE_PROFILE } from '../../customer/live-profile'
import { mergedProfileIds } from '../../customer/merged-profiles'
import { DocumentBytes } from '../../documents/document-bytes.service'
import { CentreContextStore } from '../../tenancy/centre-context.store'
import { TenantDb } from '../../tenancy/tenant-db.service'
import { documentFileName } from './document-file-name'

const PDF_TYPE = 'application/pdf'

const notFound = () => new NotFoundException('This document was not found.')

const notReady = () =>
  new AppException(HttpStatus.CONFLICT, ErrorCodeEnum.DOCUMENT_NOT_READY, 'This document is not ready yet.')

/**
 * Payments design §2.13: the two PDF downloads. `@ManualTenantTransaction()`: the row in one step, then the bytes outside
 * any transaction. A document is its customer's by its subject, through its payment or through its refund's order, since
 * a receipt names no subject; a merged duplicate's documents are the survivor's. Anything else is 404.
 */
@Injectable()
export class BillingDocumentsService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly bytes: DocumentBytes,
    private readonly centres: CentreContextStore,
    private readonly dataAccess: PersonalDataAccessService,
  ) {}

  async downloadOwn(user: AuthenticatedUser, id: string): Promise<StreamableFile> {
    const stored = await this.tenantDb.run(this.centreId(), async (tx) => {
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
      return this.readStored(tx, owned)
    })
    return this.fileOf(stored)
  }

  /** XC-16: a download of a document naming a buyer leaves a line in the access log; a receipt names nobody. */
  async downloadForStaff(id: string): Promise<StreamableFile> {
    const stored = await this.tenantDb.run(this.centreId(), async (tx) => {
      const row = await this.readStored(tx, { id })
      if (row.hasBuyer && row.subjectProfileId !== null) {
        await this.dataAccess.recordDocumentDownload(tx, row.subjectProfileId)
      }
      return row
    })
    return this.fileOf(stored)
  }

  private async readStored(
    tx: Parameters<Parameters<TenantDb['run']>[1]>[0],
    where: Prisma.BillingDocumentWhereInput,
  ): Promise<{ number: string; storageKey: string; hasBuyer: boolean; subjectProfileId: string | null }> {
    const row = await tx.billingDocument.findFirst({
      where,
      select: {
        number: true,
        renderedAt: true,
        buyer: true,
        subjectProfileId: true,
        document: { select: { storageKey: true } },
      },
    })
    if (!row) throw notFound()
    if (row.renderedAt === null) throw notReady()
    // Past its retention the PDF is gone and the number stays (§2.13): nothing is left to download.
    if (!row.document) throw notFound()
    return {
      number: row.number,
      storageKey: row.document.storageKey,
      hasBuyer: row.buyer !== null,
      subjectProfileId: row.subjectProfileId,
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
