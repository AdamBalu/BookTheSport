import { minuteOfDay, wallClock } from './localTime'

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
