import { Injectable } from '@nestjs/common'

import { CentreSite, Document } from '../../../generated/prisma'
import { ImageMapper } from '../../documents/image.mapper'
import { PublicAddressDto, PublicSiteDto } from './public-site.dto'

type ImageDocument = Pick<Document, 'id' | 'imageWidth' | 'imageHeight'>

export type PublicSiteRow = CentreSite & { mapDocument: ImageDocument | null }

export interface PublicSiteExtra {
  /** The photos' Documents, in display order. */
  photos: readonly { document: ImageDocument }[]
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
}
