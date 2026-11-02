import { useState } from 'react'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { SportIcon } from 'src/components/icons/SportIcon'
import { squash } from 'src/test/mocks/receptionCalendar.mock'
import { renderWithProviders } from 'src/test/render'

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
})
