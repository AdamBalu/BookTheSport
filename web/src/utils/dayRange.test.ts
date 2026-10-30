import { dayRuns, pickDay, previewDays, sameDays } from './dayRange'

const empty = { days: [], anchor: null }

describe('pickDay', () => {
  it('makes a range of two clicks, in week order whichever comes first', () => {
    const start = pickDay(empty, 1, false)
    expect(start).toEqual({ days: [1], anchor: 1 })
    expect(pickDay(start, 5, false)).toEqual({ days: [1, 2, 3, 4, 5], anchor: null })
    expect(pickDay(pickDay(empty, 5, false), 1, false)).toEqual({ days: [1, 2, 3, 4, 5], anchor: null })
  })

  it('takes the same day twice as that day alone, and a third click starts again', () => {
    const one = pickDay(pickDay(empty, 3, false), 3, false)
    expect(one).toEqual({ days: [3], anchor: null })
    expect(pickDay({ days: [1, 2, 3, 4, 5], anchor: null }, 7, false)).toEqual({ days: [7], anchor: 7 })
  })

  it('never wraps over the weekend', () => {
    expect(pickDay(pickDay(empty, 6, false), 2, false).days).toEqual([2, 3, 4, 5, 6])
  })

  it('toggles single days for a set that is not a range, ending an open range', () => {
    const set = [1, 3, 5].reduce<ReturnType<typeof pickDay>>((pick, day) => pickDay(pick, day, true), empty)
    expect(set).toEqual({ days: [1, 3, 5], anchor: null })
    expect(pickDay(set, 3, true).days).toEqual([1, 5])
    expect(pickDay({ days: [2], anchor: 2 }, 4, true)).toEqual({ days: [2, 4], anchor: null })
  })
})

describe('day helpers', () => {
  it('previews the open range up to the hovered day', () => {
    expect(previewDays(1, 5)).toEqual([1, 2, 3, 4, 5])
    expect(previewDays(null, 5)).toEqual([])
  })

  it('splits days into runs and compares sets', () => {
    expect(dayRuns([5, 1, 2, 3])).toEqual([
      [1, 3],
      [5, 5],
    ])
    expect(sameDays([1, 2], [1, 2])).toBe(true)
    expect(sameDays([1, 2], [1, 3])).toBe(false)
  })
})
