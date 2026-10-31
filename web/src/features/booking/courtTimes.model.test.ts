import { atCourtLimit, courtTimesOf, pickedTimes, tapDayChip, tapTime, timeRowsOf } from './courtTimes.model'
import { columnDays, columnsFrom, firstColumn, neighbourDays, prefetchDays } from './dayColumns.model'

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

describe('timeRowsOf', () => {
  it('keeps free times with a known court, those courts in display order, and a full time with none', () => {
    const rowsOut = timeRowsOf(
      [
        { chips: [chip(1110, ['b', 'a']), chip(1080, ['b']), chip(1140, [], 'taken'), chip(1170, ['x'])] },
      ] as SlotRowDto[],
      resources,
    )
    expect(rowsOut.map(({ start, courts }) => [start, courts.map(({ id }) => id)])).toEqual([
      [1080, ['b']],
      [1110, ['a', 'b']],
      [1140, []],
    ])
  })
})

describe('tapDayChip', () => {
  it('adds on the same day and starts over on another', () => {
    const selection = { day: '2026-11-04', blocks: [block('a', 1080)] }
    expect(tapDayChip(selection, '2026-11-04', 'b', 1080, 60, 4)).toEqual({
      day: '2026-11-04',
      blocks: [block('a', 1080), block('b', 1080)],
    })
    expect(tapDayChip(selection, '2026-11-05', 'b', 1080, 60, 4)).toEqual({
      day: '2026-11-05',
      blocks: [block('b', 1080)],
    })
  })
})

describe('day columns', () => {
  it('fits two at 768 px, three at 1280, four at 1440 and five by 2000', () => {
    expect(columnsFrom(2)).toBeLessThanOrEqual(768)
    expect(columnsFrom(3)).toBeLessThanOrEqual(1280)
    expect(columnsFrom(4)).toBeGreaterThan(1280)
    expect(columnsFrom(4)).toBeLessThanOrEqual(1440)
    expect(columnsFrom(5)).toBeGreaterThan(1440)
    expect(columnsFrom(5)).toBeLessThanOrEqual(2000)
  })

  it('stops at the horizon and prefetches within today and it', () => {
    expect(columnDays('2026-11-04', 3, '2026-11-05')).toEqual(['2026-11-04', '2026-11-05'])
    expect(prefetchDays('2026-11-04', 2, '2026-11-04', '2026-11-07')).toEqual(['2026-11-06', '2026-11-07'])
    expect(prefetchDays('2026-11-04', 1, '2026-11-01', '2026-11-05')).toEqual(['2026-11-03', '2026-11-05'])
    expect(neighbourDays('2026-11-04', '2026-11-04', '2026-11-30')).toEqual(['2026-11-05'])
  })

  it('moves the first column only when the selection is out of sight', () => {
    expect(firstColumn('2026-11-04', null, 1)).toBe('2026-11-04')
    expect(firstColumn('2026-11-04', '2026-11-05', 2)).toBe('2026-11-04')
    expect(firstColumn('2026-11-04', '2026-11-05', 1)).toBe('2026-11-05')
    expect(firstColumn('2026-11-04', '2026-11-03', 2)).toBe('2026-11-03')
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
