import { ApiProperty } from '@nestjs/swagger'
import { ArrayMaxSize, IsArray, IsInt } from 'class-validator'

import { ImageDto } from '../../documents/image.dto'

/** Design §3: at most this many photos per centre (400 PHOTO_LIMIT_REACHED). */
export const PHOTO_LIMIT = 12

/** A public photo of the centre, in display order. */
export class CentrePhotoDto extends ImageDto {
  @ApiProperty()
  id: number

  /** 0-based; the public page shows the photos in this order. */
  @ApiProperty()
  sortOrder: number
}

/** `PUT /site/photos/order`: every photo id of the centre exactly once, in the new order. */
export class UpdatePhotoOrderDto {
  @ApiProperty({ type: [Number], maxItems: PHOTO_LIMIT })
  @IsArray()
  @ArrayMaxSize(PHOTO_LIMIT)
  @IsInt({ each: true })
  photoIds: number[]
}
