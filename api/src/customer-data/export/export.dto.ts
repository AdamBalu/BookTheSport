import { ApiProperty } from '@nestjs/swagger'
import { IsUUID } from 'class-validator'

import { NotRequired } from '../../common/validation/not-required.decorator'

/** `POST /customers/export` (design §2.5): by group only, members valid today; the default group filters nothing. */
export class CustomerExportDto {
  @ApiProperty({ required: false, format: 'uuid' })
  @NotRequired()
  @IsUUID()
  groupId?: string
}
