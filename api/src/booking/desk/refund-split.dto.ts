import { ApiProperty } from '@nestjs/swagger'

/** A refund by the tender of the money behind it (payments design §4), in plain lines in the dialogs. */
export class RefundSplitDto {
  @ApiProperty({ type: 'integer' })
  gatewayMinor: number

  @ApiProperty({ type: 'integer' })
  cashMinor: number

  @ApiProperty({ type: 'integer' })
  terminalMinor: number

  /** Goes back on the voucher, whatever the target says. */
  @ApiProperty({ type: 'integer' })
  voucherMinor: number

  /** Goes to credit whatever the target says: credit money, a dead voucher's, money from the old system. */
  @ApiProperty({ type: 'integer' })
  creditMinor: number

  /**
   * Of `creditMinor`, not beside it: what was paid in the old system, so a dialog can say why it goes to credit whatever was
   * asked (data-migration design §7.4, G-M6). 0 on any booking that wasn't imported.
   */
  @ApiProperty({ type: 'integer' })
  importedMinor: number
}
