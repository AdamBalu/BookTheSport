import { NotificationKind } from '../../generated/prisma'
import { CentreModuleEnum, CentreModuleSet } from '../tenancy/centre-modules'

/**
 * Centre modules design §8: a queued mail that stops with its module. Every other kind goes whatever is off: a receipt, a
 * refund, a cancellation or a move states something that already happened, and `credit_expiry_warning` protects money.
 */
export const MAIL_STOPS_WHEN_OFF: Partial<Record<NotificationKind, CentreModuleEnum>> = {
  booking_reminder: CentreModuleEnum.RESERVATIONS,
  watch_slot_free: CentreModuleEnum.RESERVATIONS,
  student_status_expiry: CentreModuleEnum.STUDENT_STATUS,
  membership_expiry: CentreModuleEnum.PASSES,
}

export const mailStopped = (kind: NotificationKind, set: CentreModuleSet): boolean => {
  const module = MAIL_STOPS_WHEN_OFF[kind]
  return module !== undefined && !set[module]
}
