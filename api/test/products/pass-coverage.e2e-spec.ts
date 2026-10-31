import { drawValue, passCoverage, usesFor, valuePerUseOf } from '../../src/products/passes/pass-coverage'

const court = (key: string, minutes: number, playMinor: number, extra: { add?: number; others?: number } = {}) => ({
  key,
  minutes,
  playMinor,
  totalMinor: playMinor + (extra.add ?? 0),
  settledByOthersMinor: extra.others ?? 0,
})

/** Passes design §2.2 (PAS-2), pure. */
describe('passCoverage', () => {
  it('draws 1 use for 60 minutes and 2 for 90', () => {
    expect(usesFor(60, 60)).toBe(1)
    expect(usesFor(90, 60)).toBe(2)
    expect(usesFor(30, 60)).toBe(1)
  })

  it('covers a court whole', () => {
    expect(passCoverage([court('a', 90, 55_500)], { minutesPerUse: 60, usesLeft: 5 })).toEqual({
      courts: [{ key: 'a', uses: 2, coveredMinor: 55_500 }],
      usesNeeded: 2,
      coveredMinor: 55_500,
      remainderMinor: 0,
    })
  })

  it('with 1 use left covers the first of two courts, and the second stays to pay (E5)', () => {
    expect(passCoverage([court('a', 60, 37_000), court('b', 60, 37_000)], { minutesPerUse: 60, usesLeft: 1 })).toEqual({
      courts: [{ key: 'a', uses: 1, coveredMinor: 37_000 }],
      usesNeeded: 1,
      coveredMinor: 37_000,
      remainderMinor: 37_000,
    })
  })

  it('skips a court that does not fit, and a shorter later one still fits', () => {
    expect(passCoverage([court('a', 120, 74_000), court('b', 60, 37_000)], { minutesPerUse: 60, usesLeft: 1 })).toEqual(
      {
        courts: [{ key: 'b', uses: 1, coveredMinor: 37_000 }],
        usesNeeded: 1,
        coveredMinor: 37_000,
        remainderMinor: 74_000,
      },
    )
  })

  it('leaves add-ons out: they stay in the remainder (E6)', () => {
    expect(passCoverage([court('a', 60, 37_000, { add: 5_000 })], { minutesPerUse: 60, usesLeft: 1 })).toMatchObject({
      coveredMinor: 37_000,
      remainderMinor: 5_000,
    })
  })

  it('caps at what others have not settled, and draws nothing where nothing is left', () => {
    expect(passCoverage([court('a', 60, 37_000, { others: 10_000 })], { minutesPerUse: 60, usesLeft: 1 })).toEqual({
      courts: [{ key: 'a', uses: 1, coveredMinor: 27_000 }],
      usesNeeded: 1,
      coveredMinor: 27_000,
      remainderMinor: 0,
    })
    expect(passCoverage([court('a', 60, 37_000, { others: 37_000 })], { minutesPerUse: 60, usesLeft: 1 })).toEqual({
      courts: [],
      usesNeeded: 0,
      coveredMinor: 0,
      remainderMinor: 0,
    })
  })

  it('splits the price over all uses, rounded down, and the last use takes what is left (E18)', () => {
    const value = valuePerUseOf(10_000, 3)
    expect(value).toBe(3_333)
    expect(drawValue({ uses: 1, valuePerUseMinor: value, usesLeftAfter: 2, balanceMinor: 10_000 })).toBe(3_333)
    expect(drawValue({ uses: 1, valuePerUseMinor: value, usesLeftAfter: 1, balanceMinor: 6_667 })).toBe(3_333)
    expect(drawValue({ uses: 1, valuePerUseMinor: value, usesLeftAfter: 0, balanceMinor: 3_334 })).toBe(3_334)
    expect(valuePerUseOf(180_000, 8)).toBe(22_500)
  })
})
