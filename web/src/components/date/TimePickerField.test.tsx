import { useState } from 'react'
import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { renderWithProviders } from 'src/test/render'
import { mockViewport } from 'src/test/viewport'

import { TimePickerField } from './TimePickerField'

const Harness = ({ onChange }: { onChange: (minute: number) => void }) => {
  const [value, setValue] = useState(17 * 60)
  return (
    <TimePickerField
      label="Start"
      value={value}
      minutesStep={30}
      onChange={(minute) => {
        setValue(minute)
        onChange(minute)
      }}
    />
  )
}

beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn()
})

describe('TimePickerField on desktop', () => {
  beforeEach(() => {
    mockViewport('desktop')
  })

  it('takes a typed time and lands it on the nearest step', async () => {
    const onChange = vi.fn()
    renderWithProviders(<Harness onChange={onChange} />)
    const user = userEvent.setup()
    const field = screen.getByRole('textbox', { name: 'Start' })

    await user.clear(field)
    await user.type(field, '7.10{Enter}')

    expect(onChange).toHaveBeenCalledWith(7 * 60)
    expect(field).toHaveValue('7:00')
  })

  it('keeps the value when the typed text is not a time', async () => {
    const onChange = vi.fn()
    renderWithProviders(<Harness onChange={onChange} />)
    const user = userEvent.setup()
    const field = screen.getByRole('textbox', { name: 'Start' })

    await user.clear(field)
    await user.type(field, 'soon')
    await user.tab()

    expect(onChange).not.toHaveBeenCalled()
    expect(field).toHaveValue('17:00')
  })

  it('picks the hour and the minutes on two columns and closes after the minutes', async () => {
    const onChange = vi.fn()
    renderWithProviders(<Harness onChange={onChange} />)
    const user = userEvent.setup()

    await user.click(screen.getByRole('button', { name: 'Start: choose a time' }))
    const clock = screen.getByRole('dialog', { name: 'Start' })
    expect(within(clock).getAllByRole('option', { name: /min$/ })).toHaveLength(2)
    await user.click(within(clock).getByRole('option', { name: '9 h' }))
    expect(onChange).toHaveBeenLastCalledWith(9 * 60)
    await user.click(within(clock).getByRole('option', { name: '30 min' }))

    expect(onChange).toHaveBeenLastCalledWith(9 * 60 + 30)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Start' })).toHaveValue('9:30')
  })
})

describe('TimePickerField on a phone', () => {
  beforeEach(() => {
    mockViewport('phone')
  })

  it('collects the time in a sheet and applies it on confirm', async () => {
    const onChange = vi.fn()
    renderWithProviders(<Harness onChange={onChange} />)
    const user = userEvent.setup()

    await user.click(screen.getByRole('button', { name: 'Start: choose a time' }))
    const sheet = screen.getByRole('dialog', { name: 'Start' })
    await user.click(within(sheet).getByRole('option', { name: '8 h' }))
    expect(onChange).not.toHaveBeenCalled()
    await user.click(within(sheet).getByRole('button', { name: 'Apply' }))

    expect(onChange).toHaveBeenCalledWith(8 * 60)
  })
})
