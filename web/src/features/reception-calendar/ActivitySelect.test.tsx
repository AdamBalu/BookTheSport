import { useState } from 'react'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { SportIcon } from 'src/components/icons/SportIcon'
import { SEARCH_THRESHOLD } from 'src/components/select/selectOption'
import { squash } from 'src/test/mocks/receptionCalendar.mock'
import { renderWithProviders } from 'src/test/render'
import { declarationsFor, mockViewport } from 'src/test/viewport'

import { ActivitySelect } from './ActivitySelect'

import type { SportPreset } from 'src/api/model'

const drawingOf = (preset: SportPreset | null) =>
  render(<SportIcon preset={preset} />).container.querySelector('svg')?.innerHTML

const activities = [
  squash,
  { ...squash, id: 'bowling', name: 'Bowling', sportPreset: 'bowling' as const },
  { ...squash, id: 'custom', name: 'Minigolf', sportPreset: null },
]

const Harness = () => {
  const [value, setValue] = useState(squash.id)
  return <ActivitySelect activities={activities} value={value} onChange={setValue} />
}

describe('ActivitySelect', () => {
  it('leads with the icon of the selected sport, and gives each option its own', async () => {
    const user = userEvent.setup()
    const { container } = renderWithProviders(<Harness />)
    const leading = () => container.querySelector('svg')?.innerHTML

    expect(leading()).toBe(drawingOf('squash'))

    await user.click(screen.getByRole('button', { name: /Squash/u }))
    const bowling = await screen.findByRole('option', { name: 'Bowling' })
    expect(bowling.querySelector('svg')?.innerHTML).toBe(drawingOf('bowling'))
    expect(screen.getByRole('option', { name: 'Minigolf' }).querySelector('svg')?.innerHTML).toBe(drawingOf(null))

    await user.click(bowling)
    await user.click(screen.getByRole('button', { name: 'Confirm Bowling' }))
    expect(leading()).toBe(drawingOf('bowling'))
  })

  describe('on desktop', () => {
    const sports = (count: number) =>
      Array.from({ length: count }, (_, index) => ({
        ...squash,
        id: `sport-${String(index)}`,
        name: `Sport ${String(index)}`,
      }))
    const open = async (count: number) => {
      const options = sports(count)
      renderWithProviders(<ActivitySelect activities={options} value="sport-0" onChange={vi.fn()} />)
      await userEvent.setup().click(screen.getByRole('button', { name: /Sport 0/u }))
      return screen.findByRole('listbox')
    }

    beforeEach(() => {
      mockViewport('desktop')
    })

    it('keeps a short list in view whole, up to where search begins', async () => {
      const listbox = await open(SEARCH_THRESHOLD)
      expect(declarationsFor(listbox)).toContain('max-height:none')
      expect(screen.getAllByRole('option')).toHaveLength(SEARCH_THRESHOLD)
      expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
    })

    it('keeps the shared cap with search for a longer list', async () => {
      const listbox = await open(SEARCH_THRESHOLD + 1)
      expect(declarationsFor(listbox)).toContain('max-height:236px')
      expect(screen.getByRole('combobox', { name: 'Search' })).toBeInTheDocument()
    })
  })
})
