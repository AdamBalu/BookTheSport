import { useState } from 'react'
import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { renderWithProviders } from 'src/test/render'
import { mockViewport } from 'src/test/viewport'

import { AvailabilityDatePicker } from './AvailabilityDatePicker'
import { isoDate } from './dateFormat'
import { type Dayjs, dayjs } from './dayjs'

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

// As the date chips do it: a chosen day, and every shown month is state, so the arrow re-renders the parent.
const ChosenDayPicker = ({ maxDate }: { maxDate: string }) => {
  const [, setMonth] = useState<string | null>(null)
  return (
    <AvailabilityDatePicker
      name="Date"
      label="Other date"
      sheetTitle="Choose a day"
      value={dayjs('2026-10-30')}
      onChange={vi.fn()}
      onMonthChange={(month) => {
        setMonth(isoDate(month))
      }}
      availability={availability}
      timezone="Europe/Prague"
      maxDate={dayjs(maxDate)}
      note="Booking is open 14 days ahead"
    />
  )
}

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

      expect(screen.getByRole('gridcell', { name: '30 October, free' })).toBeEnabled()
      expect(screen.getByRole('gridcell', { name: '31 October, full' })).toBeEnabled()
      expect(screen.getByRole('gridcell', { name: '20 October' })).toBeDisabled()
      expect(screen.getByRole('gridcell', { name: '29 October' })).toHaveAttribute('aria-current', 'date')
      expect(screen.getByText('Free')).toBeInTheDocument()
      expect(screen.getByText('Full')).toBeInTheDocument()
    })

    it('picks a day and closes the popover', async () => {
      const onChange = vi.fn<DayHandler>()
      renderPicker({ onChange })
      const user = await openPicker()

      await user.click(screen.getByRole('gridcell', { name: '30 October, free' }))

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

    it('stays on the month it went to when a chosen day re-renders the parent', async () => {
      renderWithProviders(<ChosenDayPicker maxDate="2026-11-12" />)
      const user = await openPicker()

      await user.click(screen.getByRole('button', { name: 'Next month' }))

      expect(screen.getByText('November 2026')).toBeInTheDocument()
      expect(screen.getByRole('gridcell', { name: '12 November' })).toBeEnabled()
      expect(screen.getByRole('gridcell', { name: '13 November' })).toBeDisabled()
    })

    it('stops at the last bookable month and says why', async () => {
      renderWithProviders(<ChosenDayPicker maxDate="2026-11-12" />)
      const user = await openPicker()

      await user.click(screen.getByRole('button', { name: 'Next month' }))

      expect(screen.getByRole('button', { name: 'Next month' })).toBeDisabled()
      expect(screen.getByText('Booking is open 14 days ahead')).toBeInTheDocument()
    })

    it('uses European conventions in English: Monday-first weeks', async () => {
      renderPicker()
      await openPicker()

      const weekdays = screen.getAllByRole('columnheader').map((header) => header.textContent)
      expect(weekdays[0]).toBe('Mon')
      expect(weekdays[6]).toBe('Sun')
    })

    it('cannot go back before the current month but can go forward', async () => {
      renderPicker()
      await openPicker()

      expect(screen.getByRole('button', { name: 'Previous month' })).toBeDisabled()
      expect(screen.getByRole('button', { name: 'Next month' })).toBeEnabled()
    })

    it.each([
      ['2026-10-24T22:30:00Z', '25 October'],
      ['2026-03-28T23:30:00Z', '29 March'],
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

      expect(screen.getByRole('gridcell', { name: '30 October, free' })).toHaveAttribute('aria-current', 'date')
      expect(screen.getByRole('gridcell', { name: '29 October' })).toBeDisabled()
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
      await user.click(within(sheet).getByRole('gridcell', { name: '30 October, free' }))
      expect(onChange).not.toHaveBeenCalled()
      await user.click(within(sheet).getByRole('button', { name: /^Show Friday/ }))

      expect(pickedDay(onChange)).toBe('2026-10-30')
    })
  })
})
