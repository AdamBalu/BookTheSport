import { ApiProperty } from '@nestjs/swagger'

import { SVG_REFUSAL_REASONS, SvgRefusalReason } from './svg-sanitiser'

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

/**
 * The reasons of a 400 SVG_NOT_SUPPORTED (`ErrorDto.details[0]`), published as the named enum `SvgRefusalReason` so the
 * web's advice per reason cannot drift from the sanitiser's list.
 */
export class SvgRefusalDto {
  @ApiProperty({ enum: SVG_REFUSAL_REASONS, enumName: 'SvgRefusalReason' })
  reason: SvgRefusalReason
}
