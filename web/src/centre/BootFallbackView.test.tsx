import { screen } from '@testing-library/react'

import { renderWithProviders } from 'src/test/render'

import { BootFallbackView } from './BootFallbackView'

describe('BootFallbackView', () => {
  it('tells the visitor no centre lives at this address', () => {
    renderWithProviders(<BootFallbackView kind="notFound" />)

    expect(screen.getByRole('heading', { level: 1, name: 'Centre not found' })).toBeInTheDocument()
    expect(screen.getByText(/No sports centre lives at this address/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Reload' })).not.toBeInTheDocument()
  })

  it('offers a reload when the centre could not be loaded', () => {
    renderWithProviders(<BootFallbackView kind="unavailable" />)

    expect(
      screen.getByRole('heading', {
        name: 'The page could not be loaded',
      }),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Reload' })).toBeInTheDocument()
  })

  it('shows the generic error for a context that breaks the contract', () => {
    renderWithProviders(<BootFallbackView kind="invalid" />)

    expect(screen.getByRole('heading', { level: 1, name: 'Something went wrong.' })).toBeInTheDocument()
    expect(screen.getByText('Please try again in a moment.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Reload' })).toBeInTheDocument()
  })
})
