import { screen } from '@testing-library/react'

import { platformMeHandler } from 'src/test/mocks/platform.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'

import { RequirePlatformAdmin } from './RequirePlatformAdmin'

const Console = () => <p>Console</p>

const renderGuard = () =>
  renderWithProviders(
    <RequirePlatformAdmin>
      <Console />
    </RequirePlatformAdmin>,
  )

describe('RequirePlatformAdmin', () => {
  it('lets a platform administrator with two-factor sign-in in', async () => {
    server.use(platformMeHandler())
    renderGuard()

    expect(await screen.findByText('Console')).toBeInTheDocument()
  })

  it('answers "not found" when the api does not know the caller as a platform administrator (404)', async () => {
    server.use(platformMeHandler({ status: 404, code: 'NOT_FOUND' }))
    renderGuard()

    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeInTheDocument()
    expect(screen.queryByText('Console')).not.toBeInTheDocument()
  })

  it('asks a platform administrator without the second factor to sign in again (403)', async () => {
    server.use(platformMeHandler({ status: 403, code: 'TWO_FACTOR_REQUIRED' }))
    renderGuard()

    expect(await screen.findByRole('heading', { name: 'Sign in with two steps' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Sign in again' })).toBeInTheDocument()
    expect(screen.queryByText('Console')).not.toBeInTheDocument()
  })
})
