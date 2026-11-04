import { fireEvent, screen } from '@testing-library/react'

import { jihCentre, severCentre } from 'src/test/fixtures/centre-context'
import { renderWithProviders } from 'src/test/render'

import { CentreLogo } from './CentreLogo'

describe('CentreLogo', () => {
  it("shows the centre's logo at its stored size next to the name", () => {
    renderWithProviders(<CentreLogo />, { centre: jihCentre })

    const logo = screen.getByRole('presentation')
    expect(logo).toHaveAttribute('src', jihCentre.look?.logo?.url)
    expect(logo).toHaveAttribute('width', '1024')
    expect(logo).toHaveAttribute('height', '1024')
    expect(screen.getByText('Sportcentrum Jih')).toBeInTheDocument()
    expect(screen.queryByText('SJ')).not.toBeInTheDocument()
  })

  it('falls back to the initials without a logo', () => {
    renderWithProviders(<CentreLogo />, { centre: severCentre })

    expect(screen.queryByRole('presentation')).not.toBeInTheDocument()
    expect(screen.getByText('SS')).toBeInTheDocument()
    expect(screen.getByText('Sportcentrum Sever')).toBeInTheDocument()
  })

  it('falls back to the initials when the logo fails to load', () => {
    renderWithProviders(<CentreLogo />, { centre: jihCentre })

    fireEvent.error(screen.getByRole('presentation'))

    expect(screen.queryByRole('presentation')).not.toBeInTheDocument()
    expect(screen.getByText('SJ')).toBeInTheDocument()
    expect(screen.getByText('Sportcentrum Jih')).toBeInTheDocument()
  })

  it('wraps a long name to two lines at the label size and keeps the full name for every reader (XC-24)', () => {
    const name = 'Tenisová a badmintonová hala <script>alert(1)</script> Sprint'
    renderWithProviders(<CentreLogo />, { centre: { ...severCentre, name } })

    const label = screen.getByText(name)
    expect(label).toHaveAttribute('title', name)
    expect(label).toHaveStyle({ minWidth: '0', overflow: 'hidden', whiteSpace: 'normal', fontSize: '15px' })
    expect(label.style.whiteSpace).not.toBe('nowrap')
  })

  it('keeps a short name at the bar size', () => {
    renderWithProviders(<CentreLogo />, { centre: severCentre })

    expect(screen.getByText('Sportcentrum Sever')).not.toHaveStyle({ fontSize: '15px' })
  })

  const wordmark = (width: number, height: number) => ({
    ...jihCentre,
    look: jihCentre.look && { ...jihCentre.look, logo: { url: '/logo.png', width, height } },
  })

  it('lets a wordmark logo stand alone, naming the centre as its text', () => {
    renderWithProviders(<CentreLogo />, { centre: wordmark(1024, 228) })

    expect(screen.getByRole('img', { name: 'Sportcentrum Jih' })).toHaveAttribute('src', '/logo.png')
    expect(screen.queryByText('Sportcentrum Jih')).not.toBeInTheDocument()
  })

  it('keeps the name beside a logo that is not a wordmark', () => {
    renderWithProviders(<CentreLogo />, { centre: wordmark(1024, 518) })

    expect(screen.getByRole('presentation')).toHaveAttribute('src', '/logo.png')
    expect(screen.getByText('Sportcentrum Jih')).toBeInTheDocument()
  })

  it('leaves a wordmark decorative where the name is not wanted', () => {
    renderWithProviders(<CentreLogo withName={false} />, { centre: wordmark(1024, 228) })

    expect(screen.getByRole('presentation')).toBeInTheDocument()
  })
})
