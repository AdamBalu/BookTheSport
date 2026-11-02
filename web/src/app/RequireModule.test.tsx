import { screen } from '@testing-library/react'

import { jihCentre } from 'src/test/fixtures/centre-context'
import { renderWithProviders } from 'src/test/render'

import { RequireModule } from './RequireModule'

const NOT_FOUND = 'Page not found'

const withOff = (...names: ('reservations' | 'passes' | 'vouchers')[]) => ({
  ...jihCentre,
  modules: { ...jihCentre.modules, ...Object.fromEntries(names.map((name) => [name, false])) },
})

describe('RequireModule', () => {
  it('shows its children with the module on', () => {
    renderWithProviders(<RequireModule needs="reservations">the page</RequireModule>)

    expect(screen.getByText('the page')).toBeInTheDocument()
  })

  it('shows "not found" and no children with the module off, with no first paint of them', () => {
    renderWithProviders(<RequireModule needs="reservations">the page</RequireModule>, {
      centre: withOff('reservations'),
    })

    expect(screen.getByRole('heading', { name: NOT_FOUND })).toBeInTheDocument()
    expect(screen.queryByText('the page')).not.toBeInTheDocument()
  })

  it('takes either of a pair', () => {
    renderWithProviders(<RequireModule anyOf={['passes', 'vouchers']}>the page</RequireModule>, {
      centre: withOff('passes'),
    })

    expect(screen.getByText('the page')).toBeInTheDocument()
  })

  it('shows "not found" with both of a pair off', () => {
    renderWithProviders(<RequireModule anyOf={['passes', 'vouchers']}>the page</RequireModule>, {
      centre: withOff('passes', 'vouchers'),
    })

    expect(screen.getByRole('heading', { name: NOT_FOUND })).toBeInTheDocument()
  })
})
