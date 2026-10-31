import type { ErasureResultDto, LoginOutcome } from 'src/api/model'

const STORAGE_KEY = 'bts-erasure-toast'

const TOAST_KEYS = {
  pending: 'account.data.toast.pending',
  removed: 'account.data.toast.removed',
  kept_other_profiles: 'account.data.toast.keptOtherProfiles',
  kept_staff: 'account.data.toast.keptStaff',
  kept_platform_admin: 'account.data.toast.keptPlatformAdmin',
} as const satisfies Record<LoginOutcome | 'pending', string>

const isToast = (stored: string | null): stored is keyof typeof TOAST_KEYS => stored !== null && stored in TOAST_KEYS

// Survives the sign-out redirect (same tab); without storage the customer just gets no toast.
export const rememberErasureToast = (result: ErasureResultDto) => {
  try {
    window.sessionStorage.setItem(STORAGE_KEY, result.pending ? 'pending' : result.loginOutcome)
  } catch {
    // The toast is best effort.
  }
}

export const takeErasureToast = () => {
  try {
    const stored = window.sessionStorage.getItem(STORAGE_KEY)
    window.sessionStorage.removeItem(STORAGE_KEY)
    return isToast(stored) ? TOAST_KEYS[stored] : null
  } catch {
    return null
  }
}
