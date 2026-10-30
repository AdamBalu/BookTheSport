import {
  addDays,
  centreToday,
  formatLocalDate,
  formatLocalDay,
  formatMmdd,
  formatShortMinute,
  minuteOfDay,
  parseLocalDateTime,
  parseMinute,
  parseMmdd,
  wallClock,
} from './localTime'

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

describe('parseMinute', () => {
  it.each([
    ['7:00', 420],
    ['07:30', 450],
    ['7.30', 450],
    ['7', 420],
    [' 22:00 ', 1320],
    ['24:00', 1440],
    ['0:00', 0],
  ])('reads %j as minute %d', (text, minute) => {
    expect(parseMinute(text)).toBe(minute)
  })

  it.each(['24:01', '25:00', '7:60', '7:5', '', 'sedm', '-1:00'])('refuses %j', (text) => {
    expect(parseMinute(text)).toBeNull()
  })

  it('writes a badge hour short', () => {
    expect(formatShortMinute(480)).toBe('8')
    expect(formatShortMinute(510)).toBe('8:30')
  })
})

describe('addDays', () => {
  it('counts calendar days across months, years and the DST night', () => {
    expect(addDays('2026-10-31', 1)).toBe('2026-11-01')
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28')
    expect(addDays('2026-10-25', 1)).toBe('2026-10-26')
  })
})

describe('parseLocalDateTime', () => {
  it('reads the Czech and the English way of writing a local date and time', () => {
    expect(parseLocalDateTime('3. 11. 2026 7:00')).toEqual({ date: '2026-11-03', minute: 420 })
    expect(parseLocalDateTime('3.11.2026  22:30')).toEqual({ date: '2026-11-03', minute: 1350 })
    expect(parseLocalDateTime('03/11/2026 24:00')).toEqual({ date: '2026-11-03', minute: 1440 })
  })

  it.each(['31. 11. 2026 7:00', '29. 2. 2027 7:00', '3. 11. 2026', '3. 11. 2026 25:00', 'zítra 7:00'])(
    'refuses %j',
    (text) => {
      expect(parseLocalDateTime(text)).toBeNull()
    },
  )
})

describe('formatLocalDate', () => {
  it('writes a calendar day without moving it, whatever the zone', () => {
    expect(formatLocalDate('2026-11-17', 'cs')).toBe('17. 11.')
    expect(formatLocalDate('2027-01-01', 'cs', true)).toBe('1. 1. 2027')
    expect(formatLocalDate('2027-01-01', 'en', true)).toBe('01/01/2027')
    expect(formatLocalDay('2026-12-24', 'cs')).toBe('24')
    expect(formatLocalDay('2026-11-07', 'en')).toBe('07')
  })
})

describe('centreToday', () => {
  it("gives the centre's calendar day, not the browser's", () => {
    expect(centreToday('Europe/Prague', new Date('2026-10-29T23:30:00.000Z'))).toBe('2026-10-30')
    expect(centreToday('Europe/Prague', new Date('2026-10-30T10:00:00.000Z'))).toBe('2026-10-30')
  })
})
