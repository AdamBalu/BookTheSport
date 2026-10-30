import { initI18n } from 'src/i18n/i18n'

import { formatBand, formatDaySet, shortBand } from './daySet'

const { t } = initI18n('cs')

describe('formatDaySet', () => {
  it.each([
    [[1, 2, 3, 4, 5], false, 'Po–Pá'],
    [[6, 7], false, 'So–Ne'],
    [[1, 2, 3, 4, 5, 6, 7], false, 'Po–Ne'],
    [[1, 3, 5], false, 'Po, St, Pá'],
    [[1, 2, 3, 5], false, 'Po–St, Pá'],
    [[], true, 'Svátky'],
    [[6, 7], true, 'So–Ne, svátky'],
  ])('writes %j (holidays %s) as "%s"', (weekdays, publicHoliday, text) => {
    expect(formatDaySet(weekdays, publicHoliday, t)).toBe(text)
  })
})

describe('formatBand', () => {
  it('writes the band, a whole day as "celý den"', () => {
    expect(formatBand(420, 900, t)).toBe('7:00–15:00')
    expect(formatBand(0, 1440, t)).toBe('celý den')
    expect(shortBand(420, 930)).toBe('7–15:30')
  })
})
