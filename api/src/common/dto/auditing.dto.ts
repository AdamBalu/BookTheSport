import { ApiProperty } from '@nestjs/swagger'

export class AuditingDto {
  @ApiProperty()
  createdAt: Date

  @ApiProperty()
  updatedAt: Date
}
