import { HttpStatus, Injectable } from '@nestjs/common'

import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { CreditService } from '../../sales/credit/credit.service'
import { CreditTopUpsService } from '../../sales/credit/credit-top-ups.service'
import { CentreContextStore } from '../../tenancy/centre-context.store'
import { PaymentStartDto } from '../payments.dto'
import { PaymentsService } from '../payments.service'
import { WalletTopUpReqDto } from './credit.dto'
import { assertTopUpAmount } from './top-up-amount'

/**
 * `POST /me/wallet/top-ups` (credit design §2.3). The order and the `created` payment, then the gateway outside any
 * transaction; nothing posts until `PAID`, when `PaymentConfirmer` charges it. A debt does not refuse: paying it from new
 * credit is a way out, and the wallet shows the debt first.
 */
@Injectable()
export class WalletTopUpsService {
  constructor(
    private readonly payments: PaymentsService,
    private readonly credit: CreditService,
    private readonly topUps: CreditTopUpsService,
    private readonly centres: CentreContextStore,
  ) {}

  start({ amountMinor, channel }: WalletTopUpReqDto): Promise<PaymentStartDto> {
    return this.payments.startForOrder(async (tx) => {
      const centre = this.centres.get()
      if (!centre) throw new Error('A credit route ran without a resolved centre.')
      const { profileId, accountId } = await this.payments.payingCaller(tx)
      assertTopUpAmount(await this.credit.rules(tx), amountMinor, centre.currency)
      const { emailNormalized, phoneE164 } = await tx.customerProfile.findUniqueOrThrow({
        where: { id: profileId },
        select: { emailNormalized: true, phoneE164: true },
      })
      if (emailNormalized === null && phoneE164 === null)
        throw new AppException(
          HttpStatus.CONFLICT,
          ErrorCodeEnum.PAYMENT_METHOD_UNAVAILABLE,
          'The payment gateway needs an e-mail or a phone number. Add one to your profile, or top up at the reception.',
        )
      await this.payments.lockPayer(tx, profileId)
      const { orderId, duePartId } = await this.topUps.create(tx, {
        profileId,
        amountMinor,
        createdByStaffId: null,
        updatedBy: accountId,
        now: new Date(),
      })
      return {
        profileId,
        updatedBy: accountId,
        parts: [{ orderId, orderDuePartId: duePartId, bookingId: null, amountMinor }],
        amountMinor,
        label: `Kredit ${orderId.slice(0, 8)}`,
        channel,
      }
    })
  }
}
