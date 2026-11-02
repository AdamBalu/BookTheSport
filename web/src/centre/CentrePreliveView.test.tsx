import { getI18n } from 'react-i18next'
import { act, screen } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { START_ROUTE } from 'src/app/routes'
import { preliveCentre } from 'src/test/fixtures/centre-context'
import { customerMe, meHandler, staffMe, supportMe } from 'src/test/mocks/me.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'

import { CentrePreliveView } from './CentrePreliveView'

const renderPage = (signedIn = true) => renderWithProviders(<CentrePreliveView />, { signedIn, centre: preliveCentre })

describe('CentrePreliveView', () => {
  it('names the centre and promises no date', () => {
    renderPage(false)

    expect(screen.getByRole('heading', { name: preliveCentre.name, level: 1 })).toBeInTheDocument()
    expect(screen.getByText('Bookings are opening here soon.')).toBeInTheDocument()
  })

  it('reads in Czech', async () => {
    await act(() => getI18n().changeLanguage('cs'))
    renderPage(false)

    expect(screen.getByText('Tady se brzy otevírá rezervace.')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Přihlásit se' })).toHaveAttribute('href', START_ROUTE)
    await act(() => getI18n().changeLanguage('en'))
  })

  it('offers a guest the way in', () => {
    renderPage(false)

    expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', START_ROUTE)
    expect(screen.queryByRole('button', { name: 'Sign out' })).not.toBeInTheDocument()
  })

  it('signs out someone the api turns away, since signing in again would loop', async () => {
    server.use(meHandler(() => customerMe))
    const user = userEvent.setup()
    const { auth } = renderPage()

    await user.click(await screen.findByRole('button', { name: 'Sign out' }))

    expect(auth.signoutRedirect).toHaveBeenCalledOnce()
    expect(screen.queryByRole('link', { name: 'Sign in' })).not.toBeInTheDocument()
  })

  it.each([
    ['staff', staffMe('reception')],
    ['support with a grant', supportMe],
  ])('takes %s on the public address back to the app', async (_who, me) => {
    server.use(meHandler(() => me))
    renderPage()

    expect(await screen.findByRole('link', { name: 'Back to the app' })).toHaveAttribute('href', START_ROUTE)
    expect(screen.queryByRole('button', { name: 'Sign out' })).not.toBeInTheDocument()
  })
})
