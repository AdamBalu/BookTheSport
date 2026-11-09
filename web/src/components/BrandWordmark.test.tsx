import { screen } from '@testing-library/react'

import { renderWithProviders } from 'src/test/render'

import { BrandWordmark } from './BrandWordmark'

describe('BrandWordmark', () => {
  it('keeps the whole name as the text people and screen readers get', () => {
    renderWithProviders(<BrandWordmark name="BookTheSport" />)
    expect(screen.getByText('BookTheSport')).toBeInTheDocument()
  })

  it('draws the middle word on its own, set apart', () => {
    const { container } = renderWithProviders(<BrandWordmark name="BookTheSport" />)
    const drawn = container.querySelector('[aria-hidden="true"]')
    expect(drawn?.textContent).toBe('BooktheSport')
    expect(drawn?.querySelector('span')?.textContent).toBe('the')
  })

  it('shows any other name as it is', () => {
    renderWithProviders(<BrandWordmark name="Sportcentrum" />)
    expect(screen.getByText('Sportcentrum')).toBeInTheDocument()
  })
})
