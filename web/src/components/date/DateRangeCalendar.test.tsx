import { useState } from 'react'
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { renderWithProviders } from 'src/test/render'

import { type DateRange, DateRangeCalendar } from './DateRangeCalendar'
import { dayjs } from './dayjs'

const Harness = ({ onApply }: { onApply: () => void }) => {
  const [range, setRange] = useState<DateRange>([null, null])
  return (
    <DateRangeCalendar
      value={range}
      onChange={setRange}
      startLabel="Valid from"
      endLabel="Valid to"
      onApply={onApply}
    />
  )
}

describe('DateRangeCalendar', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-01T10:00:00Z'))
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('sets the start on the first click and the end on the second', async () => {
    const onApply = vi.fn()
    const user = userEvent.setup()
    renderWithProviders(<Harness onApply={onApply} />)

    expect(screen.getByRole('button', { name: 'Apply' })).toBeDisabled()
    await user.click(screen.getByRole('gridcell', { name: 'November 3' }))
    expect(screen.getByRole('textbox', { name: 'Valid from' })).toHaveValue('11/3/2026')
    expect(screen.getByRole('textbox', { name: 'Valid to' })).toHaveValue('')

    await user.click(screen.getByRole('gridcell', { name: 'November 9' }))
    expect(screen.getByRole('textbox', { name: 'Valid to' })).toHaveValue('11/9/2026')
    expect(screen.getByText('7 days')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Apply' }))
    expect(onApply).toHaveBeenCalledOnce()
  })

  it('starts over when a day before the start or a third day is clicked', async () => {
    const user = userEvent.setup()
    renderWithProviders(<Harness onApply={vi.fn()} />)

    await user.click(screen.getByRole('gridcell', { name: 'November 10' }))
    await user.click(screen.getByRole('gridcell', { name: 'November 4' }))
    expect(screen.getByRole('textbox', { name: 'Valid from' })).toHaveValue('11/4/2026')
    expect(screen.getByRole('textbox', { name: 'Valid to' })).toHaveValue('')

    await user.click(screen.getByRole('gridcell', { name: 'November 4' }))
    expect(screen.getByText('1 day')).toBeInTheDocument()
    await user.click(screen.getByRole('gridcell', { name: 'November 20' }))
    expect(screen.getByRole('textbox', { name: 'Valid from' })).toHaveValue('11/20/2026')
  })

  it('opens on the month of the start', () => {
    renderWithProviders(
      <DateRangeCalendar
        value={[dayjs('2027-02-03'), null]}
        onChange={vi.fn()}
        startLabel="Valid from"
        endLabel="Valid to"
      />,
    )

    expect(screen.getByText('February 2027')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Apply' })).not.toBeInTheDocument()
  })
})
