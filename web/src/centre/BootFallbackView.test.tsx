import { screen } from '@testing-library/react'

import { renderWithProviders } from 'src/test/render'

import { BootFallbackView } from './BootFallbackView'

describe('BootFallbackView', () => {
  it('tells the visitor no centre lives at this address', () => {
    renderWithProviders(<BootFallbackView kind="notFound" />)

    expect(screen.getByRole('heading', { name: 'Centre not found' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Reload' })).not.toBeInTheDocument()
  })

  it('offers a reload when the centre could not be loaded', () => {
    renderWithProviders(<BootFallbackView kind="unavailable" />)

    expect(
      screen.getByRole('heading', {
        name: 'The centre could not be loaded. Check your connection and reload the page.',
      }),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Reload' })).toBeInTheDocument()
  })

  it('shows the generic error for a context that breaks the contract', () => {
    renderWithProviders(<BootFallbackView kind="invalid" />)

    expect(screen.getByRole('heading', { name: 'Something went wrong.' })).toBeInTheDocument()
  })
})
