import { screen } from '@testing-library/react'

import { renderWithProviders } from 'src/test/render'

import { BrandWordmark } from './BrandWordmark'

describe('BrandWordmark', () => {
  it('keeps the whole name as the text people and screen readers get', () => {
    renderWithProviders(<BrandWordmark name="Book a Sport" />)
    expect(screen.getByText('Book a Sport')).toBeInTheDocument()
  })

  it('draws the middle word on its own, set apart', () => {
    const { container } = renderWithProviders(<BrandWordmark name="Book a Sport" />)
    const drawn = container.querySelector('[aria-hidden="true"]')
    expect(drawn?.textContent).toBe('BookaSport')
    expect(drawn?.querySelector('span')?.textContent).toBe('a')
  })

  it('shows any other name as it is', () => {
    renderWithProviders(<BrandWordmark name="Sportcentrum" />)
    expect(screen.getByText('Sportcentrum')).toBeInTheDocument()
  })
})
