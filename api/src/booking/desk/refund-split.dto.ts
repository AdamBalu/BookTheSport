import { ApiProperty } from '@nestjs/swagger'

/** A refund by the tender of the money behind it (payments design §4), in plain lines in the dialogs. */
export class RefundSplitDto {
  @ApiProperty({ type: 'integer' })
  gatewayMinor: number

  @ApiProperty({ type: 'integer' })
  cashMinor: number

  @ApiProperty({ type: 'integer' })
  terminalMinor: number
}
