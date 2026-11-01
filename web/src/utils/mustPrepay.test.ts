import { mustPrepay } from './mustPrepay'

import type { BookingCheckoutDto } from 'src/api/model'

const checkout = (voucherAccepted: boolean) =>
  ({ remainderMethods: [], benefitOffers: [], passOffers: [], voucherAccepted }) as unknown as BookingCheckoutDto

describe('mustPrepay', () => {
  it('leaves a sport that takes vouchers open where a voucher can be typed', () => {
    expect(mustPrepay(checkout(true), true)).toBe(false)
  })

  it('does not count on a voucher at a centre with none', () => {
    expect(mustPrepay(checkout(true), false)).toBe(true)
  })

  it('refuses a sport that takes no voucher either way', () => {
    expect(mustPrepay(checkout(false), true)).toBe(true)
  })
})
