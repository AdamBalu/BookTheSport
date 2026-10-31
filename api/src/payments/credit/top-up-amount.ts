import { HttpStatus } from '@nestjs/common'

import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { validTopUpAmount } from '../../sales/credit/credit-rules'

/** The one refusal of the one amount rule, at the desk and online (credit design §2.3). */
export function assertTopUpAmount(...args: Parameters<typeof validTopUpAmount>): void {
  const verdict = validTopUpAmount(...args)
  if (verdict === 'off')
    throw new AppException(HttpStatus.CONFLICT, ErrorCodeEnum.CREDIT_TOP_UP_OFF, 'This centre offers no top-ups.')
  if (verdict === 'invalid')
    throw new AppException(
      HttpStatus.BAD_REQUEST,
      ErrorCodeEnum.CREDIT_TOP_UP_AMOUNT_INVALID,
      'This amount cannot be topped up.',
    )
}
