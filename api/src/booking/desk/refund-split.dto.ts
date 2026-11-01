import { ApiProperty } from '@nestjs/swagger'

/** A refund by the tender of the money behind it (payments design §4), in plain lines in the dialogs. */
export class RefundSplitDto {
  @ApiProperty({ type: 'integer' })
  gatewayMinor: number

  @ApiProperty({ type: 'integer' })
  cashMinor: number

  @ApiProperty({ type: 'integer' })
  terminalMinor: number

  /** Goes back on the voucher, whatever the target says. Nothing here and a refund above 0: it goes to credit. */
  @ApiProperty({ type: 'integer' })
  voucherMinor: number
}
