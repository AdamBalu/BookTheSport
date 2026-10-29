import { ApiProperty } from '@nestjs/swagger'

/** A public image Document: its browser-facing URL and pixel size, so every `<img>` reserves its box (no layout shift). */
export class ImageDto {
  /** `/api/files/<id>` (ADR-0009). */
  @ApiProperty()
  url: string

  @ApiProperty()
  width: number

  @ApiProperty()
  height: number
}

/** An image just uploaded: stored, but live only once a later write links its `documentId`. */
export class UploadedImageDto extends ImageDto {
  @ApiProperty({ format: 'uuid' })
  documentId: string
}
