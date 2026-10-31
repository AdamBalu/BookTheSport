import { columnFillReach, columnFillSchema, discountedPrice, fillColumn } from './columnFill'

import type { RowValues } from './priceList.schema'

const ALL = 'all'
const STUDENTS = 'students'

const row = (key: string, all: string, students: string): RowValues => ({
  key,
  weekdays: [1],
  publicHoliday: false,
  startMinute: 420,
  endMinute: 900,
  cells: { [ALL]: all, [STUDENTS]: students },
})
const fill = (rows: RowValues[], percent: number) =>
  fillColumn(rows, { sourceId: ALL, groupId: STUDENTS, percent, locale: 'cs' }).map((entry) => entry.cells[STUDENTS])

describe('price column fill', () => {
  it('rounds to the whole unit', () => {
    expect(discountedPrice(30000, 27)).toBe(21900)
    expect(discountedPrice(24500, 90)).toBe(2500)
    expect(discountedPrice(33300, 15)).toBe(28300)
    expect(discountedPrice(25000, 1)).toBe(24800)
    expect(discountedPrice(30000, 100)).toBe(0)
  })

  it('takes every row from the default price of that row and writes it as the field shows it', () => {
    expect(fill([row('a', '300', ''), row('b', '12,50', '')], 20)).toEqual(['240', '10'])
  })

  it('leaves a row with no default price as it is', () => {
    const rows = [row('a', '', ''), row('b', '  ', '99'), row('c', 'abc', '98'), row('d', '300', '')]
    expect(fill(rows, 20)).toEqual(['', '99', '98', '240'])
  })

  it('replaces prices already in the column and counts them first', () => {
    const rows = [row('a', '300', '220'), row('b', '400', ''), row('c', '', '150')]
    expect(columnFillReach(rows, ALL, STUDENTS)).toEqual({ rows: 2, replaced: 1 })
    expect(fill(rows, 50)).toEqual(['150', '200', '150'])
  })

  it('accepts a whole percentage from 1 to 100 only', () => {
    const valid = (percent: string) => columnFillSchema.safeParse({ percent }).success
    expect(['1', '20', '100'].map(valid)).toEqual([true, true, true])
    for (const text of ['', '0', '101', '12,5', '-20', '2e1', ' 20']) expect(valid(text)).toBe(false)
  })
})
