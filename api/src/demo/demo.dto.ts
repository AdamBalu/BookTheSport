// agent-stack:sample-module (deletable) — see demo.module.ts for the removal checklist.
import { ApiProperty } from '@nestjs/swagger'
import { IsNotEmpty, IsString } from 'class-validator'

import { AuditingDto } from '../common/dto/auditing.dto'

export class DemoItemPostReqDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  name: string
}

export class DemoItemDto extends AuditingDto {
  @ApiProperty()
  id: number

  @ApiProperty()
  name: string
}
