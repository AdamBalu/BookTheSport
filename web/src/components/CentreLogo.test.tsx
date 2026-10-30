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

  it('shortens a long name with an ellipsis on one line and keeps the full name for every reader (XC-24)', () => {
    const name = 'Sportcentrum <script>alert(1)</script> s opravdu velmi dlouhým názvem'
    renderWithProviders(<CentreLogo />, { centre: { ...severCentre, name } })

    const label = screen.getByText(name)
    expect(label).toHaveAttribute('title', name)
    expect(label).toHaveStyle({ minWidth: '0', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' })
  })
})
