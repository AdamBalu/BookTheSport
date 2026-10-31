import { apiErrorCode, errorMessageKey } from './apiError'

// The i18n key of a failed two-factor reset, shown in its dialog (G-A2). IDENTITY_UNAVAILABLE has its own copy because
// the code may already be deleted by then: the api released the slot, and pressing again finishes the job.
export const resetTwoFactorErrorKey = (error: unknown) => {
  switch (apiErrorCode(error)) {
    case 'RATE_LIMITED':
      return 'staff.resetTwoFactor.rateLimited'
    case 'IDENTITY_UNAVAILABLE':
      return 'staff.resetTwoFactor.failed'
    case 'STAFF_ACCOUNT_DISABLED':
      return 'staff.resetTwoFactor.accountDisabled'
    default:
      return errorMessageKey(error)
  }
}
