import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { freezeDate } from 'src/test/clock'
import { renderWithProviders } from 'src/test/render'

import { type Dayjs, dayjs } from './dayjs'
import { WeekDateCalendar } from './WeekDateCalendar'

const cell = (name: string) => screen.getByRole('gridcell', { name })
const expectBand = (names: string[], band: 'chosen' | 'preview') => {
  for (const name of names) expect(cell(name)).toHaveAttribute('data-week-band', band)
}
const bandCount = (band: 'chosen' | 'preview') =>
  screen.getAllByRole('gridcell').filter((day) => day.getAttribute('data-week-band') === band).length

const WEEK_OF_15_MARCH = ['15 March', '16 March', '17 March', '18 March', '19 March', '20 March', '21 March']
const ACROSS_MONTHS = ['29 March', '30 March', '31 March', '1 April', '2 April', '3 April', '4 April']
const ACROSS_YEARS = ['28 December', '29 December', '30 December', '31 December', '1 January', '2 January', '3 January']

const renderWeek = (value: string, onChange = vi.fn<(day: Dayjs) => void>()) => {
  renderWithProviders(<WeekDateCalendar value={dayjs(value)} onChange={onChange} timezone="Europe/Prague" />)
  return onChange
}

describe('WeekDateCalendar', () => {
  freezeDate('2027-03-17T10:00:00Z')

  it('draws the chosen week Monday to Sunday and keeps today marked', () => {
    renderWeek('2027-03-19')

    expectBand(WEEK_OF_15_MARCH, 'chosen')
    expect(bandCount('chosen')).toBe(WEEK_OF_15_MARCH.length)
    for (const name of WEEK_OF_15_MARCH) expect(cell(name)).toHaveAttribute('aria-selected', 'true')
    expect(cell('17 March')).toHaveAttribute('aria-current', 'date')
    expect(cell('14 March')).not.toHaveAttribute('data-week-band')
  })

  it('highlights the whole hovered week and clears it when the pointer leaves', async () => {
    const user = userEvent.setup()
    renderWeek('2027-03-19')

    await user.hover(cell('10 March'))
    expectBand(['8 March', '9 March', '10 March', '11 March', '12 March', '13 March', '14 March'], 'preview')
    expect(bandCount('preview')).toBe(WEEK_OF_15_MARCH.length)

    await user.hover(cell('17 March'))
    expect(bandCount('preview')).toBe(0)
    expect(bandCount('chosen')).toBe(WEEK_OF_15_MARCH.length)

    await user.hover(cell('25 March'))
    expect(cell('22 March')).toHaveAttribute('data-week-band', 'preview')
    await user.unhover(cell('25 March'))
    expect(bandCount('preview')).toBe(0)
  })

  it('selects the week of the clicked day, also from a day of the next month', async () => {
    const user = userEvent.setup()
    const onChange = renderWeek('2027-03-19')

    await user.click(cell('2 April'))

    expect(onChange).toHaveBeenCalledOnce()
    expect(onChange.mock.lastCall?.[0].format('YYYY-MM-DD')).toBe('2027-04-02')
  })

  it('shows a week across a month whole', () => {
    renderWeek('2027-03-31')

    expect(screen.getByText('March 2027')).toBeInTheDocument()
    expectBand(ACROSS_MONTHS, 'chosen')
  })

  it('shows a week across a month from the later month too', () => {
    renderWeek('2027-04-02')

    expect(screen.getByText('April 2027')).toBeInTheDocument()
    expectBand(ACROSS_MONTHS, 'chosen')
  })

  it('shows a week across a year whole', () => {
    renderWeek('2026-12-30')

    expect(screen.getByText('December 2026')).toBeInTheDocument()
    expectBand(ACROSS_YEARS, 'chosen')
  })

  it('shows the same band on keyboard focus', async () => {
    const user = userEvent.setup()
    renderWeek('2027-03-19')

    act(() => {
      cell('19 March').focus()
    })
    await user.keyboard('{ArrowDown}')

    await waitFor(() => {
      expect(cell('26 March')).toHaveFocus()
    })
    expect(bandCount('preview')).toBe(WEEK_OF_15_MARCH.length)
    expect(cell('22 March')).toHaveAttribute('data-week-band', 'preview')
    expect(bandCount('chosen')).toBe(WEEK_OF_15_MARCH.length)
  })

  it('stays on the month it was moved to while the pointer crosses the weeks', async () => {
    const user = userEvent.setup()
    renderWeek('2027-03-19')

    await user.click(screen.getByRole('button', { name: 'Next month' }))
    await user.hover(await screen.findByRole('gridcell', { name: '14 April' }))

    expect(screen.getByText('April 2027')).toBeInTheDocument()
    expect(cell('12 April')).toHaveAttribute('data-week-band', 'preview')
  })

  it('has no hover band on touch', () => {
    renderWeek('2027-03-19')

    fireEvent.pointerOver(cell('10 March'), { pointerType: 'touch' })

    expect(bandCount('preview')).toBe(0)
  })
})
