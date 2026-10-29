import { isAxiosError } from 'axios'

import { apiErrorCode } from 'src/utils/apiError'

import { useTwoFactorStore } from './twoFactor.store'

const FORBIDDEN = 403

export const flagTwoFactorRequired = (error: unknown) => {
  if (!isAxiosError(error) || error.response?.status !== FORBIDDEN) return
  if (apiErrorCode(error) === 'TWO_FACTOR_REQUIRED') useTwoFactorStore.getState().require()
}
