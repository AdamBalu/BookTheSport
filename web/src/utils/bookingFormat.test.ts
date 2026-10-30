import { leadTime, tierThreshold } from './bookingFormat'

describe('tierThreshold', () => {
  it('writes a threshold in hours below two days, in days from two whole days, else in minutes', () => {
    expect(tierThreshold(1440)).toEqual({ unit: 'hours', count: 24 })
    expect(tierThreshold(2880)).toEqual({ unit: 'days', count: 2 })
    expect(tierThreshold(2940)).toEqual({ unit: 'hours', count: 49 })
    expect(tierThreshold(90)).toEqual({ unit: 'minutes', count: 90 })
  })
})

describe('leadTime', () => {
  it('rounds down to the largest unit reached', () => {
    expect(leadTime(10 * 60 + 59)).toEqual({ unit: 'hours', count: 10 })
    expect(leadTime(47 * 60)).toEqual({ unit: 'hours', count: 47 })
    expect(leadTime(3 * 1440 + 400)).toEqual({ unit: 'days', count: 3 })
    expect(leadTime(42.5)).toEqual({ unit: 'minutes', count: 42 })
    expect(leadTime(-5)).toEqual({ unit: 'minutes', count: 0 })
  })
})
