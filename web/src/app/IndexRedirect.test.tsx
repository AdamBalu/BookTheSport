import { Route, Routes, useLocation } from 'react-router'
import { screen } from '@testing-library/react'

import { renderWithProviders } from 'src/test/render'

import { IndexRedirect } from './IndexRedirect'
import { HOME_ROUTE } from './routes'

const LocationProbe = () => {
  const { pathname, search, hash } = useLocation()
  return <output>{`${pathname}${search}${hash}`}</output>
}

describe('IndexRedirect', () => {
  it('keeps the OIDC callback parameters when it redirects to the start page', () => {
    renderWithProviders(
      <Routes>
        <Route index element={<IndexRedirect />} />
        <Route path={HOME_ROUTE} element={<LocationProbe />} />
      </Routes>,
      { route: '/?code=abc&state=xyz#frag' },
    )

    expect(screen.getByRole('status')).toHaveTextContent(`${HOME_ROUTE}?code=abc&state=xyz#frag`)
  })
})
