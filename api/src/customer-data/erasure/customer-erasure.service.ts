import { Injectable } from '@nestjs/common'
import { Transactional, TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { DocumentService } from '../../documents/document.service'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { CentreContextStore } from '../../tenancy/centre-context.store'
import { TenantDb } from '../../tenancy/tenant-db.service'
import { AccountErasureService } from './account-erasure.service'
import { AnonymiseCustomerDto, AnonymisedCustomerDto, CustomerErasurePreviewDto } from './erasure.dto'
import { ErasureMapper } from './erasure.mapper'
import { ProfileErasureService } from './profile-erasure.service'

/** The centre admin's erasure for a customer, e.g. a walk-in with no login of their own (design §14.1 call 9). */
@Injectable()
export class CustomerErasureService {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly tenantDb: TenantDb,
    private readonly erasure: ProfileErasureService,
    private readonly documents: DocumentService,
    private readonly centres: CentreContextStore,
    private readonly mapper: ErasureMapper,
    private readonly logins: AccountErasureService,
  ) {}

  @Transactional()
  async preview(customerId: string): Promise<CustomerErasurePreviewDto> {
    return this.mapper.mapCustomerPreviewToDto(await this.erasure.preview(this.txHost.tx, customerId, new Date()))
  }

  /**
   * One tenant step, then outside it the bytes and the login rule (design §2.3 step 6, ADR-0021). A retry answers the first
   * one's instant. The answer says nothing about the login (XC-3), so the rule's failure is logged and never answered.
   */
  async anonymise(customerId: string, body: AnonymiseCustomerDto): Promise<AnonymisedCustomerDto> {
    const centre = this.centres.get()
    if (!centre) throw new Error('An erasure needs a resolved centre (CentreScope required).')
    const mode = {
      kind: 'staff',
      acceptDebt: body.acceptDebt,
      acceptCredit: body.acceptCredit ?? false,
      acceptPass: body.acceptPass ?? false,
    } as const
    const { anonymisedAt, storageKeys, accountId } = await this.tenantDb.run(centre.id, async (tx) => {
      const erased = await this.erasure.erase(tx, customerId, mode, new Date())
      const profile = await tx.customerProfile.findUniqueOrThrow({
        where: { id: customerId },
        select: { anonymisedAt: true },
      })
      if (profile.anonymisedAt === null) throw new Error('An erased profile has no anonymisedAt.')
      return {
        anonymisedAt: profile.anonymisedAt,
        storageKeys: erased?.storageKeys ?? [],
        accountId: erased?.accountId,
      }
    })
    await this.documents.removeFiles(storageKeys)
    if (accountId) await this.logins.afterProfileErasedOrLog((fn) => this.tenantDb.run(centre.id, fn), accountId)
    return { anonymisedAt }
  }
}
