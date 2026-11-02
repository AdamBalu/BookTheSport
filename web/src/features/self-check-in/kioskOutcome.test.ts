import { AxiosError, type AxiosResponse } from 'axios'

import { kioskOutcomeOf } from './kioskOutcome'

const refusal = (status: number, code: string) =>
  new AxiosError('refused', undefined, undefined, undefined, { status, data: { code } } as AxiosResponse)

describe('kioskOutcomeOf', () => {
  it('reads a module switched off as "off", though it answers 404', () => {
    expect(kioskOutcomeOf(refusal(404, 'MODULE_OFF'))).toEqual({ kind: 'off' })
  })

  it('still reads a code that is not ours as unknown', () => {
    expect(kioskOutcomeOf(refusal(404, 'BOOKING_NOT_FOUND'))).toEqual({ kind: 'unknown' })
  })

  it('still reads self check-in being off as "off"', () => {
    expect(kioskOutcomeOf(refusal(409, 'SELF_CHECK_IN_OFF'))).toEqual({ kind: 'off' })
  })

  it('unpairs only on a 401', () => {
    expect(kioskOutcomeOf(refusal(401, 'UNAUTHORIZED'))).toEqual({ kind: 'unpaired' })
  })
})
