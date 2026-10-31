import { HttpStatus, Injectable } from '@nestjs/common'
import { Transactional, TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { ActorKind, RefundReason, Tender } from '../../../generated/prisma'
import { ActorContextStore } from '../../auth/authorization/actor-context.store'
import { assertMayRefund } from '../../auth/authorization/staff-permissions'
import { CompanyService } from '../../centre/company/company.service'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { CustomerProfileLock } from '../../customer/profile-lock'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { CreditService } from '../../sales/credit/credit.service'
import { CreditTopUpsService } from '../../sales/credit/credit-top-ups.service'
import { RefundsService } from '../../sales/refunds/refunds.service'
import { DeskPayoutReqDto } from '../desk/desk-payments.dto'
import { DeskTopUpTenderEnum } from '../desk/desk-payments.enum'
import { REFUND_INCLUDE, RefundMapper } from '../refunds/refund.mapper'
import { RefundDto } from '../refunds/refunds.dto'

/**
 * `POST /reception/customers/:customerId/credit/payouts` (CRD-5, credit design §2.7). The request's id is locked first,
 * because a new order leaves a double tap nothing else to wait on; the credit note comes last, for its number's row (§6).
 */
@Injectable()
export class DeskPayoutsService {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly actors: ActorContextStore,
    private readonly company: CompanyService,
    private readonly profiles: CustomerProfileLock,
    private readonly credit: CreditService,
    private readonly topUps: CreditTopUpsService,
    private readonly refunds: RefundsService,
    private readonly mapper: RefundMapper,
  ) {}

  @Transactional()
  async payout(customerId: string, body: DeskPayoutReqDto): Promise<RefundDto> {
    const { staff } = this.actors.get()
    if (!staff) throw new Error('A payout needs a staff actor (Access.staff).')
    assertMayRefund(staff)
    const tx = this.txHost.tx
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`desk-payout:${body.clientRequestId}`}, 0))`
    const replay = await tx.refund.findFirst({
      where: {
        clientRequestId: body.clientRequestId,
        reason: RefundReason.credit_payout,
        order: { customerProfileId: customerId },
      },
      include: REFUND_INCLUDE,
    })
    if (replay) return this.mapper.mapRefundToDto(replay)
    await this.profiles.share(tx, customerId)
    if (!(await this.credit.rules(tx)).payoutAllowed)
      throw new AppException(HttpStatus.CONFLICT, ErrorCodeEnum.CREDIT_PAYOUT_OFF, 'This centre pays out no credit.')
    if (!(await this.company.isComplete(tx)))
      throw new AppException(
        HttpStatus.CONFLICT,
        ErrorCodeEnum.COMPANY_INCOMPLETE,
        'Fill in the company details and the number series first.',
      )
    const refund = await this.topUps.payout(tx, {
      profileId: customerId,
      expectedMinor: body.expectedMinor,
      tender: body.tender === DeskTopUpTenderEnum.CASH ? Tender.cash : Tender.card_terminal,
      staffId: staff.staffMemberId,
      updatedBy: staff.userAccountId,
      clientRequestId: body.clientRequestId,
      actor: { kind: ActorKind.staff, staffId: staff.staffMemberId },
      now: new Date(),
    })
    await this.refunds.issueDocumentsOf(tx, [refund])
    return this.mapper.mapRefundToDto(
      await tx.refund.findUniqueOrThrow({ where: { id: refund.id }, include: REFUND_INCLUDE }),
    )
  }
}
