import { ApiProperty } from '@nestjs/swagger'
import { Transform } from 'class-transformer'
import { IsString } from 'class-validator'

import { SupportGrantStateEnum } from '../../auth/authorization/support-grant-state'
import { CharLength } from '../../common/validation/char-length.decorator'
import { NoControlCharacters } from '../../common/validation/no-control-characters.decorator'

/** `centre_support_grant_shape`: the reason is 10–300 characters. */
const SUPPORT_REASON_MIN = 10
const SUPPORT_REASON_MAX = 300

/** Line breaks and tabs, with the spaces around them. */
const LINE_BREAKS = /\s*[\t\r\n]+\s*/g

const singleLine = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.normalize('NFC').replace(LINE_BREAKS, ' ').trim() : value

export class CreateSupportRequestReqDto {
  /** Why support needs the access; the centre admin sees it (plain text, XC-19). NFC, one line, trimmed. */
  @ApiProperty({ minLength: SUPPORT_REASON_MIN, maxLength: SUPPORT_REASON_MAX })
  @Transform(singleLine)
  @IsString()
  @CharLength(SUPPORT_REASON_MIN, SUPPORT_REASON_MAX)
  @NoControlCharacters()
  reason: string
}

export class SupportRequestCentreDto {
  @ApiProperty({ format: 'uuid' })
  id: string

  @ApiProperty()
  slug: string

  @ApiProperty()
  name: string
}

/** XC-20 (customers design §4.2): one of the calling platform admin's own requests ("Moje žádosti"). */
export class PlatformSupportRequestDto {
  @ApiProperty({ format: 'uuid' })
  id: string

  @ApiProperty({ type: SupportRequestCentreDto })
  centre: SupportRequestCentreDto

  @ApiProperty({ enum: SupportGrantStateEnum, enumName: 'SupportGrantState' })
  state: SupportGrantStateEnum

  @ApiProperty()
  reason: string

  @ApiProperty({ type: Date })
  requestedAt: Date

  /** Set once the centre admin approved it. */
  @ApiProperty({ type: Date, nullable: true })
  validUntil: Date | null

  /** The centre's web origin, where support signs in to read: its custom domain in stage and production. */
  @ApiProperty()
  centreUrl: string
}
