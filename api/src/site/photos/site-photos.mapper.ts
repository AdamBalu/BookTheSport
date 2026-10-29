import { Injectable } from '@nestjs/common'

import { CentrePhoto, Document } from '../../../generated/prisma'
import { ImageMapper } from '../../documents/image.mapper'
import { CentrePhotoDto } from './site-photos.dto'

export type CentrePhotoRow = Pick<CentrePhoto, 'id' | 'sortOrder'> & {
  document: Pick<Document, 'id' | 'imageWidth' | 'imageHeight'>
}

@Injectable()
export class SitePhotosMapper {
  constructor(private readonly images: ImageMapper) {}

  mapCentrePhotoToDto(photo: CentrePhotoRow): CentrePhotoDto {
    const { url, width, height } = this.images.mapDocumentToImageDto(photo.document)
    return { id: photo.id, url, width, height, sortOrder: photo.sortOrder }
  }
}
