import { screen } from '@testing-library/react'

import { jihCentre, zapadCentre } from 'src/test/fixtures/centre-context'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'

import { BootFallbackView } from './BootFallbackView'

describe('BootFallbackView', () => {
  it('tells the visitor no centre lives at this address', () => {
    renderWithProviders(<BootFallbackView context={{ kind: 'notFound' }} />)

    expect(screen.getByRole('heading', { level: 1, name: 'Centre not found' })).toBeInTheDocument()
    expect(screen.getByText(/No sports centre lives at this address/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Reload' })).not.toBeInTheDocument()
  })

  it('offers a reload when the centre could not be loaded', () => {
    renderWithProviders(<BootFallbackView context={{ kind: 'unavailable' }} />)

    expect(
      screen.getByRole('heading', {
        name: 'The page could not be loaded',
      }),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Reload' })).toBeInTheDocument()
  })

  it('shows the generic error for a context that breaks the contract', () => {
    renderWithProviders(<BootFallbackView context={{ kind: 'invalid' }} />)

    expect(screen.getByRole('heading', { level: 1, name: 'Something went wrong.' })).toBeInTheDocument()
    expect(screen.getByText('Please try again in a moment.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Reload' })).toBeInTheDocument()
  })

  it("shows a suspended centre's name, initials and the one sentence, without asking the api anything", () => {
    const requests: string[] = []
    const record = ({ request }: { request: Request }) => {
      requests.push(request.url)
    }
    server.events.on('request:start', record)

    renderWithProviders(<BootFallbackView context={{ kind: 'suspended', centre: zapadCentre }} />, {
      centre: zapadCentre,
    })

    expect(screen.getByRole('heading', { level: 1, name: 'Sportcentrum Západ' })).toBeInTheDocument()
    expect(screen.getByText('Bookings at this centre are not available right now.')).toBeInTheDocument()
    expect(screen.getByText('SZ')).toBeInTheDocument()
    expect(screen.queryByRole('presentation')).not.toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
    expect(requests).toEqual([])
    server.events.removeListener('request:start', record)
  })

  it("shows a suspended centre's own logo when it has one", () => {
    const suspendedJih = { ...jihCentre, status: 'suspended' as const, suspended: true }
    renderWithProviders(<BootFallbackView context={{ kind: 'suspended', centre: suspendedJih }} />)

    expect(screen.getByRole('heading', { level: 1, name: 'Sportcentrum Jih' })).toBeInTheDocument()
    expect(screen.getByRole('presentation')).toHaveAttribute('src', jihCentre.look?.logo?.url)
    expect(screen.queryByText('SJ')).not.toBeInTheDocument()
  })
})
