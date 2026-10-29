import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { renderWithProviders } from 'src/test/render'
import { mockViewport } from 'src/test/viewport'

import { AvailabilityDatePicker } from './AvailabilityDatePicker'
import { isoDate } from './dateFormat'

import type { Dayjs } from './dayjs'

const availability = { '2026-10-20': 'free', '2026-10-30': 'free', '2026-10-31': 'soldOut' } as const

type DayHandler = (day: Dayjs) => void

const pickedDay = (handler: ReturnType<typeof vi.fn<DayHandler>>) => {
  const day = handler.mock.lastCall?.[0]
  return day ? isoDate(day) : null
}

const renderPicker = (props: { onChange?: DayHandler; onMonthChange?: DayHandler } = {}) =>
  renderWithProviders(
    <AvailabilityDatePicker
      name="Date"
      label="Other date"
      sheetTitle="Choose a day"
      value={null}
      onChange={props.onChange ?? vi.fn()}
      onMonthChange={props.onMonthChange}
      availability={availability}
      timezone="Europe/Prague"
    />,
  )

const openPicker = async () => {
  const user = userEvent.setup()
  await user.click(screen.getByRole('button', { name: 'Date: Other date' }))
  return user
}

describe('AvailabilityDatePicker', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-10-29T10:00:00Z'))
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  describe('on desktop', () => {
    beforeEach(() => {
      mockViewport('desktop')
    })

    it('marks free and sold-out days, fades past days and outlines today', async () => {
      renderPicker()
      await openPicker()

      expect(screen.getByRole('gridcell', { name: 'October 30, free' })).toBeEnabled()
      expect(screen.getByRole('gridcell', { name: 'October 31, full' })).toBeEnabled()
      expect(screen.getByRole('gridcell', { name: 'October 20' })).toBeDisabled()
      expect(screen.getByRole('gridcell', { name: 'October 29' })).toHaveAttribute('aria-current', 'date')
      expect(screen.getByText('Free')).toBeInTheDocument()
      expect(screen.getByText('Full')).toBeInTheDocument()
    })

    it('picks a day and closes the popover', async () => {
      const onChange = vi.fn<DayHandler>()
      renderPicker({ onChange })
      const user = await openPicker()

      await user.click(screen.getByRole('gridcell', { name: 'October 30, free' }))

      expect(pickedDay(onChange)).toBe('2026-10-30')
      expect(screen.queryByRole('grid')).not.toBeInTheDocument()
    })

    it('reports the shown month so availability can be fetched', async () => {
      const onMonthChange = vi.fn<DayHandler>()
      renderPicker({ onMonthChange })
      const user = await openPicker()

      await user.click(screen.getByRole('button', { name: 'Next month' }))

      expect(screen.getByText('November 2026')).toBeInTheDocument()
      expect(pickedDay(onMonthChange)).toBe('2026-11-01')
    })

    it('cannot go back before the current month but can go forward', async () => {
      renderPicker()
      await openPicker()

      expect(screen.getByRole('button', { name: 'Previous month' })).toBeDisabled()
      expect(screen.getByRole('button', { name: 'Next month' })).toBeEnabled()
    })

    it.each([
      ['2026-10-24T22:30:00Z', 'October 25'],
      ['2026-03-28T23:30:00Z', 'March 29'],
    ])('keeps today right across the DST change at %s', async (now, today) => {
      vi.setSystemTime(new Date(now))
      renderPicker()
      await openPicker()

      expect(screen.getByRole('gridcell', { name: today })).toHaveAttribute('aria-current', 'date')
    })

    it("computes today in the centre's timezone", async () => {
      vi.setSystemTime(new Date('2026-10-29T23:30:00Z'))
      renderPicker()
      await openPicker()

      expect(screen.getByRole('gridcell', { name: 'October 30, free' })).toHaveAttribute('aria-current', 'date')
      expect(screen.getByRole('gridcell', { name: 'October 29' })).toBeDisabled()
    })
  })

  describe('on a phone', () => {
    beforeEach(() => {
      mockViewport('phone')
    })

    it('opens a sheet and commits the day on confirm', async () => {
      const onChange = vi.fn<DayHandler>()
      renderPicker({ onChange })
      const user = await openPicker()

      const sheet = screen.getByRole('dialog', { name: 'Choose a day' })
      await user.click(within(sheet).getByRole('gridcell', { name: 'October 30, free' }))
      expect(onChange).not.toHaveBeenCalled()
      await user.click(within(sheet).getByRole('button', { name: /^Show Friday/ }))

      expect(pickedDay(onChange)).toBe('2026-10-30')
    })
  })
})
