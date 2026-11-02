import { Injectable } from '@nestjs/common'

import { CentreSite, Document, ProductKind } from '../../../generated/prisma'
import { toLocalDate } from '../../catalogue/availability/local-time'
import { ImageMapper } from '../../documents/image.mapper'
import { ProductKindEnum } from '../../products/holdings/holdings.enum'
import { HoldingsService } from '../../products/holdings/holdings.service'
import { PublicAddressDto, PublicProductDto, PublicSiteDto } from './public-site.dto'

type ImageDocument = Pick<Document, 'id' | 'imageWidth' | 'imageHeight'>

export type PublicSiteRow = CentreSite & { mapDocument: ImageDocument | null }

export interface PublicSiteExtra {
  /** The photos' Documents, in display order. */
  photos: readonly { document: ImageDocument }[]
}

type PublicProductRow = Awaited<ReturnType<HoldingsService['getOnSaleToGuests']>>[number]

export interface PublicProductExtra {
  onlinePayments: boolean
}

const KINDS: Record<ProductKind, ProductKindEnum> = {
  [ProductKind.pass]: ProductKindEnum.PASS,
  [ProductKind.membership]: ProductKindEnum.MEMBERSHIP,
  [ProductKind.gift_voucher]: ProductKindEnum.GIFT_VOUCHER,
}

@Injectable()
export class PublicSiteMapper {
  constructor(private readonly images: ImageMapper) {}

  mapPublicSiteToDto(site: PublicSiteRow, extra: PublicSiteExtra): PublicSiteDto {
    const address: PublicAddressDto = {
      street: site.addressStreet,
      postalCode: site.addressPostalCode,
      city: site.addressCity,
      note: site.addressNote,
    }
    const { latitude, longitude } = site
    return {
      tagline: site.tagline,
      description: site.description,
      address: Object.values(address).some((value) => value !== null) ? address : null,
      location: latitude !== null && longitude !== null ? { latitude, longitude } : null,
      mapImage: site.mapDocument ? this.images.mapDocumentToImageDto(site.mapDocument) : null,
      contactPhone: site.contactPhoneE164,
      contactEmail: site.contactEmail,
      photos: extra.photos.map((photo) => this.images.mapDocumentToImageDto(photo.document)),
      terms:
        site.termsText === null
          ? null
          : { text: site.termsText, version: site.termsVersion, updatedAt: site.termsUpdatedAt },
      rulesText: site.rulesText,
      privacyText: site.privacyText,
    }
  }

  mapPublicProductToDto(product: PublicProductRow, extra: PublicProductExtra): PublicProductDto {
    return {
      id: product.id,
      kind: KINDS[product.kind],
      name: product.name,
      priceMinor: product.priceMinor,
      validityMonths: product.validityMonths,
      validUntilDate: product.validUntilDate === null ? null : toLocalDate(product.validUntilDate),
      periodMonths: product.periodMonths,
      items: product.items.map((item) => ({ activityName: item.activity.name, uses: item.uses })),
      onlinePurchase: product.soldOnline && extra.onlinePayments,
    }
  }

  mapArrayPublicProductToDto(products: readonly PublicProductRow[], extra: PublicProductExtra): PublicProductDto[] {
    return products.map((product) => this.mapPublicProductToDto(product, extra))
  }
}
