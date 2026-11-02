import { screen } from '@testing-library/react'

import { renderWithProviders } from 'src/test/render'

import { OptionAttributes } from './OptionAttributes'
import { useCourtAttributes } from './useCourtAttributes'

import type { CourtSurface } from 'src/api/model'

const Attributes = ({ surface, surfaceName }: { surface: CourtSurface | null; surfaceName: string | null }) => {
  const attributesOf = useCourtAttributes()
  return <OptionAttributes items={attributesOf({ surface, surfaceName, indoor: true })} />
}

describe('a court attribute', () => {
  it('reads the name of a named surface', () => {
    renderWithProviders(<Attributes surface="other" surfaceName="Tartan" />)
    expect(screen.getByRole('img', { name: 'Tartan' })).toBeInTheDocument()
  })

  it('reads the label with no name', () => {
    renderWithProviders(<Attributes surface="other" surfaceName={null} />)
    expect(screen.getByRole('img', { name: 'Other' })).toBeInTheDocument()
  })

  it('has no surface attribute with no surface', () => {
    renderWithProviders(<Attributes surface={null} surfaceName={null} />)
    expect(screen.getAllByRole('img')).toHaveLength(1)
  })

  it('keeps markup in a name as text', () => {
    renderWithProviders(<Attributes surface="other" surfaceName="<script>alert(1)</script>" />)
    expect(screen.getByRole('img', { name: '<script>alert(1)</script>' })).toBeInTheDocument()
    expect(document.querySelector('script')).toBeNull()
  })
})
