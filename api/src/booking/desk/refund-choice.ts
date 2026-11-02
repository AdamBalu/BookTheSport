import { HttpStatus } from '@nestjs/common'

import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { RefundChoiceDto } from '../../common/dto/refund-choice.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { RefundChoice } from '../../sales/settlement/settlement.port'
import { CentreModuleSet } from '../../tenancy/centre-modules'
import { requireRefundTarget } from '../../tenancy/require-module'

/** What staff chose for a refund of `refundMinor`; null when nothing goes back. Above 0 they say: 400 otherwise (§4). */
export function refundChoiceOf(
  refundMinor: number,
  body: RefundChoiceDto | undefined,
  modules: CentreModuleSet,
): RefundChoice | null {
  if (refundMinor <= 0) return null
  if (body === undefined)
    throw new AppException(
      HttpStatus.BAD_REQUEST,
      ErrorCodeEnum.REFUND_REASON_REQUIRED,
      'Say where the refund goes and why.',
    )
  requireRefundTarget(modules, body.target)
  return { target: body.target, reason: body.reason, note: body.note ?? null }
}
