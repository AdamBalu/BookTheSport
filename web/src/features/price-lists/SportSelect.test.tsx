import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { SEARCH_THRESHOLD } from 'src/components/select/selectOption'
import { renderWithProviders } from 'src/test/render'
import { declarationsFor, mockViewport } from 'src/test/viewport'

import { SportSelect } from './SportSelect'

import type { ActivityDto } from 'src/api/model'

const openWith = async (count: number) => {
  const activities = Array.from(
    { length: count },
    (_, index) => ({ id: `id-${String(index)}`, name: `Hra ${String(index)}`, sportPreset: null }) as ActivityDto,
  )
  renderWithProviders(<SportSelect activities={activities} value="id-0" onChange={vi.fn()} />)
  await userEvent.setup().click(screen.getByRole('button', { name: /Hra 0/u }))
  return screen.findByRole('listbox')
}

describe('SportSelect', () => {
  beforeEach(() => {
    mockViewport('desktop')
  })

  it('reads a short list whole, up to where search begins', async () => {
    expect(declarationsFor(await openWith(SEARCH_THRESHOLD))).toContain('max-height:none')
  })

  it('keeps the shared cap on a longer list', async () => {
    expect(declarationsFor(await openWith(SEARCH_THRESHOLD + 1))).toContain('max-height:236px')
  })
})
