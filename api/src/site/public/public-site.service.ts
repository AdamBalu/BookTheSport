import { Injectable } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { IMAGE_DOCUMENT_SELECT } from '../../documents/image.mapper'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { HoldingsService } from '../../products/holdings/holdings.service'
import { CentreContextStore } from '../../tenancy/centre-context.store'
import { PHOTO_ORDER } from '../photos/site-photos.service'
import { PublicProductDto, PublicSiteDto } from './public-site.dto'
import { PublicSiteMapper } from './public-site.mapper'

@Injectable()
export class PublicSiteService {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly centres: CentreContextStore,
    private readonly holdings: HoldingsService,
    private readonly mapper: PublicSiteMapper,
  ) {}

  /** Runs in the request's tenant transaction: the site and its photos are one snapshot of the resolved centre. */
  async get(): Promise<PublicSiteDto> {
    const centre = this.centres.get()
    if (!centre) throw new Error('The public site needs a resolved centre (CentreScope required).')
    const centreId = centre.id
    const site = await this.txHost.tx.centreSite.findUniqueOrThrow({
      where: { centreId },
      include: { mapDocument: { select: IMAGE_DOCUMENT_SELECT } },
    })
    const photos = await this.txHost.tx.centrePhoto.findMany({
      where: { centreId },
      select: { document: { select: IMAGE_DOCUMENT_SELECT } },
      orderBy: PHOTO_ORDER,
    })
    return this.mapper.mapPublicSiteToDto(site, { photos })
  }

  async products(): Promise<PublicProductDto[]> {
    const { onlinePayments } = this.centres.modules()
    return this.mapper.mapArrayPublicProductToDto(await this.holdings.getOnSaleToGuests(), { onlinePayments })
  }
}
