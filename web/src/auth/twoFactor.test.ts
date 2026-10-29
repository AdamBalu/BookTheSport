import { AxiosError, AxiosHeaders } from 'axios'

import { flagTwoFactorRequired } from './twoFactor'
import { useTwoFactorStore } from './twoFactor.store'

const apiError = (status: number, code: string) =>
  new AxiosError('failed', 'ERR_BAD_REQUEST', undefined, undefined, {
    status,
    statusText: '',
    headers: {},
    config: { headers: new AxiosHeaders() },
    data: { statusCode: status, code, message: code },
  })

describe('flagTwoFactorRequired', () => {
  afterEach(() => {
    useTwoFactorStore.setState({ required: false })
  })

  it('switches to the re-sign-in view on 403 TWO_FACTOR_REQUIRED', () => {
    flagTwoFactorRequired(apiError(403, 'TWO_FACTOR_REQUIRED'))

    expect(useTwoFactorStore.getState().required).toBe(true)
  })

  it('ignores every other failure', () => {
    flagTwoFactorRequired(apiError(403, 'FORBIDDEN'))
    flagTwoFactorRequired(apiError(401, 'TWO_FACTOR_REQUIRED'))
    flagTwoFactorRequired(new Error('network'))

    expect(useTwoFactorStore.getState().required).toBe(false)
  })
})
