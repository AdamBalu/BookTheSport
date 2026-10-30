import { HttpStatus } from '@nestjs/common'

import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { exclusionViolation } from '../../common/exceptions/exclusion-violation'

/** XC-7: the exclusion constraint over a resource's active booking windows (customer-booking migration). */
const BOOKING_NO_OVERLAP = 'booking_no_overlap'

export const slotTaken = () =>
  new AppException(HttpStatus.CONFLICT, ErrorCodeEnum.SLOT_TAKEN, 'Someone else has just booked this time.')

/**
 * Rethrows a booking write's exclusion violation as 409 `SLOT_TAKEN`, anything else unchanged (ADR-0042 pattern). A
 * 23P01 arrives as Prisma `P2039`, which the global filter does not map, so the booking write maps it by the model it
 * wrote; the constraint name only cross-checks it (`''`: a localised server names none).
 */
export function rethrowBookingOverlap(error: unknown): never {
  const violated = exclusionViolation(error)
  if (violated !== null && (violated === '' || violated === BOOKING_NO_OVERLAP)) throw slotTaken()
  throw error
}
