import { Injectable } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { IMAGE_DOCUMENT_SELECT } from '../documents/image.mapper'
import { ExtendedPrismaClient } from '../prisma/prisma.client'
import { CentreContextStore, ResolvedCentre } from '../tenancy/centre-context.store'
import { CentreContextDto } from './centre-context.dto'
import { CentreContextMapper } from './centre-context.mapper'

@Injectable()
export class CentreContextService {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly store: CentreContextStore,
    private readonly mapper: CentreContextMapper,
  ) {}

  /** Runs inside the request's tenant transaction: `centre_site` is visible only for the resolved centre (RLS). */
  async get(): Promise<CentreContextDto> {
    const centre = this.store.get()
    if (!centre) throw new Error('The centre context needs a resolved centre (CentreScope required).')
    return this.getResolved(centre)
  }

  async getScript(): Promise<string> {
    const centre = this.store.get()
    return this.mapper.mapCentreContextToScript(centre ? await this.getResolved(centre) : null)
  }

  private async getResolved({ id }: ResolvedCentre): Promise<CentreContextDto> {
    const centre = await this.txHost.tx.centre.findUniqueOrThrow({
      where: { id },
      include: { site: { include: { logoDocument: { select: IMAGE_DOCUMENT_SELECT } } } },
    })
    return this.mapper.mapCentreContextToDto(centre)
  }
}
