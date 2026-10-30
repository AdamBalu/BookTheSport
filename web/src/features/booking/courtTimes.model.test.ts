import { atCourtLimit, courtTimesOf, pickedTimes, tapTime } from './courtTimes.model'

import type { SlotChipDto, SlotResourceDto, SlotRowDto } from 'src/api/model'

const chip = (start: number, resourceIds: string[], state: SlotChipDto['state'] = 'free'): SlotChipDto => ({
  startMinute: start,
  endMinute: start + 60,
  state,
  startsAt: state === 'none' ? null : `at-${String(start)}`,
  resourceIds,
})
const rows: SlotRowDto[] = [
  { chips: [chip(1080, ['a', 'b']), chip(1110, ['b']), chip(1140, [], 'taken'), chip(1170, [], 'none')] },
] as SlotRowDto[]
const resources = [
  { id: 'a', name: 'Kurt 1' },
  { id: 'b', name: 'Kurt 2' },
  { id: 'c', name: 'Kurt 3' },
] as SlotResourceDto[]
const block = (resourceId: string, start: number, minutes = 60) => ({ resourceId, start, minutes })

describe('courtTimesOf', () => {
  it("lists only a court's free starts", () => {
    expect(courtTimesOf(rows, 'b').map(({ start }) => start)).toEqual([1080, 1110])
    expect(courtTimesOf(rows, 'a')).toEqual([{ start: 1080, end: 1140, startsAt: 'at-1080' }])
    expect(courtTimesOf(rows, 'c')).toEqual([])
  })
})

describe('pickedTimes', () => {
  it('keeps display order, whatever the order of the taps', () => {
    const picked = pickedTimes(rows, resources, [block('b', 1110), block('a', 1080)], 60, 4)
    expect(picked.map(({ id }) => id)).toEqual(['a', 'b'])
  })

  it('drops a taken time, another length and whatever passes the limit', () => {
    expect(pickedTimes(rows, resources, [block('a', 1110)], 60, 4)).toEqual([])
    expect(pickedTimes(rows, resources, [block('a', 1080, 90)], 60, 4)).toEqual([])
    expect(pickedTimes(rows, resources, [block('a', 1080), block('b', 1110)], 60, 1)).toHaveLength(1)
  })
})

describe('tapTime', () => {
  it('adds another court, moves a time on the same court and removes the chosen one', () => {
    const one = [block('a', 1080)]
    expect(tapTime(one, 'b', 1080, 60, 4)).toEqual([block('a', 1080), block('b', 1080)])
    expect(tapTime(one, 'a', 1110, 60, 4)).toEqual([block('a', 1110)])
    expect(tapTime(one, 'a', 1080, 60, 4)).toEqual([])
  })

  it('swaps courts when the limit is one', () => {
    expect(tapTime([block('a', 1080)], 'b', 1110, 60, 1)).toEqual([block('b', 1110)])
    expect(atCourtLimit(1, 1)).toBe(false)
  })

  it('adds nothing past the limit but still moves a chosen court', () => {
    const two = [block('a', 1080), block('b', 1080)]
    expect(tapTime(two, 'c', 1080, 60, 2)).toEqual(two)
    expect(tapTime(two, 'a', 1110, 60, 2)).toEqual([block('b', 1080), block('a', 1110)])
  })

  it('reaches the limit at that many courts', () => {
    expect(atCourtLimit(1, 2)).toBe(false)
    expect(atCourtLimit(2, 2)).toBe(true)
  })
})
