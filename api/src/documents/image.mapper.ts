import { Injectable } from '@nestjs/common'

import { Document } from '../../generated/prisma'
import { browserFileUrl } from '../files/config'
import { ImageDto } from './image.dto'

type ImageDocument = Pick<Document, 'id' | 'imageWidth' | 'imageHeight'>

/** What `mapDocumentToImageDto` reads: select it on every relation to an image Document. */
export const IMAGE_DOCUMENT_SELECT = { id: true, imageWidth: true, imageHeight: true } as const

@Injectable()
export class ImageMapper {
  /** Only image Documents carry a size (the `document_image_size` CHECK); anything else is a programming error. */
  mapDocumentToImageDto(document: ImageDocument): ImageDto {
    const { id, imageWidth, imageHeight } = document
    if (imageWidth === null || imageHeight === null) throw new Error('The Document is not an image.')
    return { url: browserFileUrl(id), width: imageWidth, height: imageHeight }
  }
}
