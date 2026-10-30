import { useState } from 'react'
import { fireEvent, screen } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { renderWithProviders } from 'src/test/render'

import { DayRangePicker, type DaySelection } from './DayRangePicker'

const Harness = ({ initial = { weekdays: [], publicHoliday: false } }: { initial?: DaySelection }) => {
  const [value, setValue] = useState<DaySelection>(initial)
  return (
    <>
      <DayRangePicker
        label="Days"
        value={value}
        onChange={setValue}
        describe={(selection) => `Chosen ${selection.weekdays.join(',')}${selection.publicHoliday ? ' +h' : ''}`}
      />
      <output>{JSON.stringify(value)}</output>
    </>
  )
}

const day = (name: string) => screen.getByRole('button', { name })
const chosen = () => JSON.parse(screen.getByRole('status').textContent) as DaySelection

describe('DayRangePicker', () => {
  it('picks a range with two clicks and guides between them', async () => {
    const user = userEvent.setup()
    renderWithProviders(<Harness />)
    expect(screen.getByText('Click the first and the last day. Add single days with Ctrl.')).toBeInTheDocument()

    await user.click(day('Friday'))
    expect(screen.getByText('Now click the last day.')).toBeInTheDocument()
    expect(screen.getByText('From Fri, choose the last day')).toBeInTheDocument()
    await user.hover(day('Wednesday'))
    expect(day('Thursday')).toHaveAttribute('data-preview', 'true')
    expect(day('Wednesday')).toHaveAttribute('data-hovered', 'true')

    await user.click(day('Monday'))
    expect(chosen()).toEqual({ weekdays: [1, 2, 3, 4, 5], publicHoliday: false })
    expect(day('Tuesday')).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByText('Chosen 1,2,3,4,5')).toBeInTheDocument()
    expect(screen.getByText('Mon–Fri chosen')).toBeInTheDocument()
  })

  it('toggles single days with Ctrl and the holidays on their own', async () => {
    const user = userEvent.setup()
    renderWithProviders(<Harness />)

    await user.keyboard('{Control>}')
    await user.click(day('Monday'))
    await user.click(day('Wednesday'))
    await user.click(day('Friday'))
    await user.keyboard('{/Control}')
    await user.click(screen.getByRole('button', { name: 'Public holidays' }))

    expect(chosen()).toEqual({ weekdays: [1, 3, 5], publicHoliday: true })
    expect(screen.getByText('Mon, Wed, Fri and public holidays chosen')).toBeInTheDocument()
  })

  it('has one tab stop; arrows move, Enter picks, Ctrl + Space toggles', async () => {
    const user = userEvent.setup()
    renderWithProviders(<Harness initial={{ weekdays: [6, 7], publicHoliday: false }} />)

    await user.tab()
    expect(day('Saturday')).toHaveFocus()
    expect(day('Monday')).toHaveAttribute('tabindex', '-1')
    await user.keyboard('{Home}{Enter}{ArrowRight}{ArrowRight}{Enter}')
    expect(chosen().weekdays).toEqual([1, 2, 3])
    await user.keyboard('{End}{Control>} {/Control}')
    expect(chosen().weekdays).toEqual([1, 2, 3, 7])
  })

  describe('dragging', () => {
    // jsdom has no layout: the day "under the pointer" is the one the test moves to.
    let under: Element | null = null
    beforeEach(() => {
      document.elementFromPoint = () => under
    })
    const drag = (pointerType: 'mouse' | 'touch', from: string, path: string[]) => {
      const pointer = { pointerId: 1, pointerType, button: 0 }
      under = day(from)
      fireEvent.pointerDown(day(from), pointer)
      for (const name of path) {
        under = day(name)
        fireEvent.pointerMove(day(from), pointer)
      }
      fireEvent.pointerUp(day(from), pointer)
      fireEvent.click(day(from))
    }

    it.each(['mouse', 'touch'] as const)('drags a range right and left with a %s, in week order', (pointerType) => {
      renderWithProviders(<Harness />)

      drag(pointerType, 'Tuesday', ['Wednesday', 'Thursday'])
      expect(chosen().weekdays).toEqual([2, 3, 4])
      expect(screen.getByText('Tue–Thu chosen')).toBeInTheDocument()

      drag(pointerType, 'Friday', ['Thursday', 'Tuesday'])
      expect(chosen().weekdays).toEqual([2, 3, 4, 5])
    })

    it('previews the dragged range, and a press without moving is the first click', async () => {
      const user = userEvent.setup()
      renderWithProviders(<Harness />)
      const pointer = { pointerId: 1, pointerType: 'mouse', button: 0 }
      under = day('Friday')
      fireEvent.pointerDown(day('Friday'), pointer)
      under = day('Tuesday')
      fireEvent.pointerMove(day('Friday'), pointer)
      expect(day('Wednesday')).toHaveAttribute('data-preview', 'true')
      expect(day('Tuesday')).toHaveAttribute('data-hovered', 'true')
      fireEvent.pointerUp(day('Friday'), pointer)

      await user.click(day('Sunday'))
      expect(screen.getByText('Now click the last day.')).toBeInTheDocument()
      await user.click(day('Saturday'))
      expect(chosen().weekdays).toEqual([6, 7])
    })
  })
})
