import { HttpStatus } from '@nestjs/common'

import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { exclusionViolation } from '../../common/exceptions/exclusion-violation'
import { isWriteConflict } from '../../common/exceptions/write-conflict'

/** XC-7: the exclusion constraint over a resource's active booking windows (customer-booking migration). */
const BOOKING_NO_OVERLAP = 'booking_no_overlap'

/** 409 SLOT_TAKEN naming the taken courts in request order (design §18.3); none named when unknown. */
export const slotTaken = (resourceIds: readonly string[] = []) =>
  new AppException(
    HttpStatus.CONFLICT,
    ErrorCodeEnum.SLOT_TAKEN,
    'Someone else has just booked this time.',
    resourceIds.length > 0 ? [...resourceIds] : undefined,
  )

/**
 * Rethrows a booking write's exclusion violation as 409 `SLOT_TAKEN` naming `resourceIds` (the court whose insert
 * failed), anything else unchanged (ADR-0042 pattern). A 23P01 arrives as Prisma `P2039`, which the global filter does
 * not map, so the booking write maps it by the model it wrote; the constraint name only cross-checks it (`''`: a
 * localised server names none). A deadlock at this write is the same lost race: two writes in flight over one time each
 * wait for the other at the constraint, and PostgreSQL ends one of them (any other write's deadlock is the filter's 409).
 */
export function rethrowBookingOverlap(error: unknown, resourceIds: readonly string[] = []): never {
  const violated = exclusionViolation(error)
  if (violated !== null && (violated === '' || violated === BOOKING_NO_OVERLAP)) throw slotTaken(resourceIds)
  if (isWriteConflict(error)) throw slotTaken(resourceIds)
  throw error
}
