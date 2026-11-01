import { HttpStatus, Injectable } from '@nestjs/common'

import { Payment, Tender } from '../../../generated/prisma'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { LedgerService } from '../../sales/ledger/ledger.service'
import { PaidPayment, PaymentPostingService } from '../../sales/payments/payment-posting.service'
import { TenantTx } from '../../sales/settlement/settlement.port'

type VoucherSpend = Omit<PaidPayment, 'tender' | 'giftVoucherId' | 'roundingMinor' | 'tenderedMinor'>

/**
 * Voucher money drawn: a `Payment` with `Tender.voucher` (passes design §3), so its parts, replay key, refund walk and
 * receipt are the existing ones. That the money is there is decided here, under the voucher's row lock. The caller locked
 * its orders first, then runs `syncPaid` and issues the receipt, as for credit.
 */
@Injectable()
export class VoucherSpendService {
  constructor(
    private readonly ledger: LedgerService,
    private readonly posting: PaymentPostingService,
  ) {}

  async spend(tx: TenantTx, voucherId: string, input: VoucherSpend): Promise<Payment> {
    const availableMinor = await this.available(tx, voucherId, input.paidAt)
    if (input.amountMinor > availableMinor)
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCodeEnum.PAYMENT_AMOUNT_MISMATCH,
        'This is more than the voucher has available.',
        [String(availableMinor)],
      )
    return this.posting.recordPaid(tx, {
      ...input,
      tender: Tender.voucher,
      giftVoucherId: voucherId,
      roundingMinor: 0,
      tenderedMinor: null,
    })
  }

  /** What it can spend now, 0 once voided, with its row locked until the transaction ends. */
  async available(tx: TenantTx, voucherId: string, now: Date): Promise<number> {
    const [voucher] = await tx.$queryRaw<{ voidedAt: Date | null }[]>`
      SELECT v.voided_at AS "voidedAt" FROM product_gift_voucher v
      WHERE v.centre_id = app_current_centre_id() AND v.id = ${voucherId}::uuid
      FOR NO KEY UPDATE`
    if (!voucher) throw new Error('A voucher that passed the gate is still there.')
    return voucher.voidedAt === null ? this.ledger.voucherAvailable(tx, voucherId, now) : 0
  }
}
