import { apiErrorCode } from 'src/utils/apiError'

import { useTwoFactorStore } from './twoFactor.store'

export const flagTwoFactorRequired = (error: unknown) => {
  if (apiErrorCode(error) === 'TWO_FACTOR_REQUIRED') useTwoFactorStore.getState().require()
}
