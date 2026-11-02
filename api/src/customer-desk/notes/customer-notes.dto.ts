import { ApiProperty } from '@nestjs/swagger'
import { Transform } from 'class-transformer'
import { IsString } from 'class-validator'

import { CharLength } from '../../common/validation/char-length.decorator'
import { NoControlCharacters } from '../../common/validation/no-control-characters.decorator'

const NOTE_TEXT_MIN = 1
const NOTE_TEXT_MAX = 500

/** A staff note (customers design §2.8): plain text with line breaks, 1–500 characters after trimming; never edited. */
export class CreateCustomerNoteDto {
  @ApiProperty({ minLength: NOTE_TEXT_MIN, maxLength: NOTE_TEXT_MAX })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.normalize('NFC').replace(/\r\n?/g, '\n').trim() : value,
  )
  @IsString()
  @CharLength(NOTE_TEXT_MIN, NOTE_TEXT_MAX)
  @NoControlCharacters()
  text: string
}
