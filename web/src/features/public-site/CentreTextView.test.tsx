import { screen } from '@testing-library/react'

import { severCentre } from 'src/test/fixtures/centre-context'
import { jihPublicSite, publicSiteHandler, severPublicSite } from 'src/test/mocks/publicSite.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'

import { CentreTextView } from './CentreTextView'

describe('CentreTextView', () => {
  it('shows the terms as paragraphs with their version and the date in the centre time zone', async () => {
    server.use(publicSiteHandler(jihPublicSite))
    renderWithProviders(<CentreTextView text="terms" />, { signedIn: false })

    expect(screen.getByRole('heading', { level: 1, name: 'Terms and cancellation policy' })).toBeInTheDocument()
    // 2026-10-31T23:30Z is already 1 November in Prague.
    expect(await screen.findByText('Version 3 · valid from 01/11/2026')).toBeInTheDocument()
    const first = await screen.findByText(/^1\. Rezervace/)
    expect(first.tagName).toBe('P')
    expect(first).toHaveTextContent('1. Rezervace Rezervace je platná po zaplacení.')
    expect(screen.getByText(/^2\. Storno/)).not.toBe(first)
    expect(screen.getByRole('link', { name: 'Back' })).toHaveAttribute('href', '/')
  })

  it('shows the operating rules without a version line', async () => {
    server.use(publicSiteHandler(jihPublicSite))
    renderWithProviders(<CentreTextView text="rules" />, { signedIn: false })

    expect(await screen.findByText('Vstup na kurty je povolen pouze ve sportovní obuvi.')).toBeInTheDocument()
    expect(screen.queryByText(/^Version/)).not.toBeInTheDocument()
  })

  it('shows a note instead of a blank page when the centre has not published the text', async () => {
    server.use(publicSiteHandler(severPublicSite))
    renderWithProviders(<CentreTextView text="privacy" />, { signedIn: false, centre: severCentre })

    expect(screen.getByRole('heading', { level: 1, name: 'Privacy notice' })).toBeInTheDocument()
    expect(
      await screen.findByText('The centre has not published this text yet. Please ask at the reception.'),
    ).toBeInTheDocument()
  })
})
