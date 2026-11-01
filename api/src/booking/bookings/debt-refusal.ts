import { HttpStatus } from '@nestjs/common'

import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'

/** 409 BOOKING_BLOCKED_DEBT [owedMinor]: what a hold, a confirmation and an online purchase answer a debtor (BKG-13). */
export const debtRefusal = (owedMinor: number): AppException =>
  new AppException(
    HttpStatus.CONFLICT,
    ErrorCodeEnum.BOOKING_BLOCKED_DEBT,
    'You owe the centre money: book or buy online again once it is paid.',
    [String(owedMinor)],
  )
