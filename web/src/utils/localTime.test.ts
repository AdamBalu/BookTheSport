import { formatMmdd, minuteOfDay, parseMmdd, wallClock } from './localTime'

describe('minuteOfDay', () => {
  it("reads an instant on the centre's clock, whatever the browser's zone", () => {
    expect(minuteOfDay('2026-10-29T06:00:00.000Z', 'Europe/Prague', '2026-10-29')).toBe(420)
    expect(minuteOfDay('2026-10-29T07:00:00.000Z', 'Europe/Bratislava', '2026-10-29')).toBe(480)
  })

  it("reads the next local midnight as the day's end, 24:00", () => {
    expect(minuteOfDay('2026-10-29T23:00:00.000Z', 'Europe/Prague', '2026-10-29')).toBe(1440)
    expect(minuteOfDay('2026-10-28T23:00:00.000Z', 'Europe/Prague', '2026-10-29')).toBe(0)
  })

  it('follows the DST change: the same wall hours are different UTC instants on 25 October 2026', () => {
    expect(minuteOfDay('2026-10-24T05:00:00.000Z', 'Europe/Prague', '2026-10-24')).toBe(420)
    expect(minuteOfDay('2026-10-25T06:00:00.000Z', 'Europe/Prague', '2026-10-25')).toBe(420)
    expect(minuteOfDay('2026-10-25T00:30:00.000Z', 'Europe/Prague', '2026-10-25')).toBe(150)
    expect(minuteOfDay('2026-10-25T01:30:00.000Z', 'Europe/Prague', '2026-10-25')).toBe(150)
    expect(minuteOfDay('2026-10-25T23:00:00.000Z', 'Europe/Prague', '2026-10-25')).toBe(1440)
  })
})

describe('wallClock', () => {
  it("gives the centre's calendar day, not the browser's", () => {
    expect(wallClock('2026-10-29T23:30:00.000Z', 'Europe/Prague')).toEqual({ date: '2026-10-30', minute: 30 })
    expect(new Date('2026-10-29T23:30:00.000Z').getDate()).toBe(29)
  })
})

describe('season days (MMDD)', () => {
  it.each([
    ['1. 5.', 501],
    ['30. 9.', 930],
    ['1.5', 501],
    ['1/10', 1001],
    [' 31. 12. ', 1231],
    ['29. 2.', 229],
    ['0. 5.', null],
    ['32. 1.', null],
    ['31. 4.', null],
    ['30. 2.', null],
    ['1/13', null],
    ['1. 0.', null],
    ['1. 5. 2026', null],
    ['', null],
  ])('reads %j as %j', (text, mmdd) => {
    expect(parseMmdd(text)).toBe(mmdd)
  })

  it.each([
    [501, '1. 5.'],
    [930, '30. 9.'],
    [1231, '31. 12.'],
    [229, '29. 2.'],
  ])('writes %j as %j and reads it back', (mmdd, text) => {
    expect(formatMmdd(mmdd)).toBe(text)
    expect(parseMmdd(formatMmdd(mmdd))).toBe(mmdd)
  })
})
