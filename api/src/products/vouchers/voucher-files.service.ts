import { HttpStatus, Injectable, NotFoundException, StreamableFile } from '@nestjs/common'

import { Prisma } from '../../../generated/prisma'
import { AuditService } from '../../audit/audit.service'
import { PersonalDataAccessService } from '../../audit/personal-data-access.service'
import { AuthenticatedUser } from '../../auth/authentication/jwt.types'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { mergedProfileIds } from '../../customer/merged-profiles'
import { ownProfileId } from '../../customer/own-profile'
import { DocumentBytes } from '../../documents/document-bytes.service'
import { TenantTx } from '../../sales/settlement/settlement.port'
import { CentreContextStore } from '../../tenancy/centre-context.store'
import { TenantDb } from '../../tenancy/tenant-db.service'

const PDF_TYPE = 'application/pdf'

const notFound = () => new NotFoundException('This voucher was not found.')

/**
 * The two downloads of a voucher's PDF (passes design §7). `@ManualTenantTransaction()`: the row in one step, then the
 * bytes outside any transaction. `purchaserProfileId` says only who may download it; anything else is 404.
 */
@Injectable()
export class VoucherFilesService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly bytes: DocumentBytes,
    private readonly centres: CentreContextStore,
    private readonly dataAccess: PersonalDataAccessService,
    private readonly audit: AuditService,
  ) {}

  async downloadOwn(user: AuthenticatedUser, id: string): Promise<StreamableFile> {
    const centreId = this.centreId()
    const stored = await this.tenantDb.run(centreId, async (tx) => {
      const profileId = await ownProfileId(tx, { subject: user.id, centreId })
      if (profileId === null) throw notFound()
      const purchaserProfileId = { in: [profileId, ...(await mergedProfileIds(tx, profileId))] }
      return this.readStored(tx, { id, purchaserProfileId })
    })
    return this.fileOf(stored)
  }

  /**
   * XC-16: a printed code is spendable money, so the desk's download leaves a line, under the buyer it was sold to. The
   * audit log says which voucher and which staff member on every download, an erased buyer's too, and never the code.
   */
  async downloadForStaff(id: string): Promise<StreamableFile> {
    const stored = await this.tenantDb.run(this.centreId(), async (tx) => {
      const row = await this.readStored(tx, { id })
      // An erased buyer's link is gone (§9.1), and the log's rows name a customer: nobody is left to name.
      if (row.purchaserProfileId !== null) await this.dataAccess.recordDocumentDownload(tx, row.purchaserProfileId)
      await this.audit.record(tx, {
        entityType: 'GiftVoucher',
        entityId: id,
        oldValues: { pdfDownloaded: null },
        newValues: { pdfDownloaded: true },
        ...(row.purchaserProfileId === null ? {} : { anchors: { customerProfileId: row.purchaserProfileId } }),
      })
      return row
    })
    return this.fileOf(stored)
  }

  private async readStored(
    tx: TenantTx,
    where: Prisma.GiftVoucherWhereInput,
  ): Promise<{ storageKey: string; last4: string | null; purchaserProfileId: string | null }> {
    const row = await tx.giftVoucher.findFirst({
      where,
      select: {
        codeHash: true,
        codeLast4: true,
        purchaserProfileId: true,
        document: { select: { storageKey: true } },
      },
    })
    if (!row) throw notFound()
    if (row.codeHash === null)
      throw new AppException(HttpStatus.CONFLICT, ErrorCodeEnum.VOUCHER_NOT_READY, 'This voucher is not ready yet.')
    // An imported voucher has a hash and no PDF (§9.5): the customer holds the old paper.
    if (!row.document) throw notFound()
    return { storageKey: row.document.storageKey, last4: row.codeLast4, purchaserProfileId: row.purchaserProfileId }
  }

  private async fileOf({ storageKey, last4 }: { storageKey: string; last4: string | null }): Promise<StreamableFile> {
    return new StreamableFile(await this.bytes.read(storageKey), {
      type: PDF_TYPE,
      disposition: `attachment; filename="poukaz-${last4 ?? ''}.pdf"`,
    })
  }

  private centreId(): string {
    const centre = this.centres.get()
    if (!centre) throw new Error('A voucher download ran without a resolved centre.')
    return centre.id
  }
}
