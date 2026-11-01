import { screen } from '@testing-library/react'

import { renderWithProviders } from 'src/test/render'

import { ChoiceGroup } from './ChoiceGroup'

const tiles = (titles: string[], stacked = false) => {
  renderWithProviders(
    <ChoiceGroup
      name="tiles"
      label="Tiles"
      raised
      stackOnPhone
      spanOdd
      stacked={stacked}
      options={titles.map((title) => ({ value: title, title, caption: null }))}
      value={null}
      onChange={() => undefined}
    />,
  )
}
const columnOf = (name: string) =>
  getComputedStyle(screen.getByRole('radio', { name }).closest('label') as Element).gridColumn.replace(/\s/g, '')

describe('ChoiceGroup spanOdd', () => {
  it('gives a lone tile the whole row', () => {
    tiles(['One'])
    expect(columnOf('One')).toBe('1/-1')
  })

  it('keeps two tiles in their columns', () => {
    tiles(['One', 'Two'])
    expect(columnOf('One')).not.toBe('1/-1')
    expect(columnOf('Two')).not.toBe('1/-1')
  })

  it('gives an odd last tile the whole row, and only that one', () => {
    tiles(['One', 'Two', 'Three'])
    expect(columnOf('One')).not.toBe('1/-1')
    expect(columnOf('Three')).toBe('1/-1')
  })
})
