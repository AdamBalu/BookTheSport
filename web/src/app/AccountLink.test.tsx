import { Route, Routes } from 'react-router'
import { http, HttpResponse } from 'msw'
import { screen, waitFor } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { getWalletGetWalletQueryKey } from 'src/api/endpoints/credit/credit'
import { stenaCentre } from 'src/test/fixtures/centre-context'
import { customerMe, customerProfile, meHandler, staffMe } from 'src/test/mocks/me.mock'
import { walletOf } from 'src/test/mocks/wallet.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'
import { mockViewport } from 'src/test/viewport'
import { formatMoney } from 'src/utils/money'

import { AccountLink } from './AccountLink'
import { PROFILE_ROUTE } from './routes'

const NAME = 'Jana Nováková'
const EMAIL = customerMe.account.email
const CZK = /CZK|Kč/
const figure = (minor: number) => formatMoney(minor, 'CZK', 'en').replace(/\s/gu, ' ')
const WALLET_URL = 'http://localhost/api/me/wallet'

const walletReturns = (balanceMinor: number) => {
  server.use(
    http.get(WALLET_URL, ({ request }) => {
      expect(request.headers.get('Authorization')).toMatch(/^Bearer /)
      return HttpResponse.json(walletOf({ balanceMinor, availableMinor: balanceMinor }))
    }),
  )
}

const renderLink = (children = <AccountLink />, route = '/') =>
  renderWithProviders(
    <Routes>
      <Route path="/" element={children} />
      <Route
        path={PROFILE_ROUTE}
        element={
          <>
            <p>Profile page</p>
            {children}
          </>
        }
      />
    </Routes>,
    { route },
  )

const link = () => screen.findByRole('link', { name: /^Account/ })

describe('AccountLink', () => {
  beforeEach(() => {
    window.localStorage.clear()
    mockViewport('desktop')
    server.use(meHandler(() => customerMe))
    walletReturns(124000)
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('shows the name at this centre at once and the credit from the server when it is ready', async () => {
    let answer: () => void = () => undefined
    server.use(
      http.get(WALLET_URL, async () => {
        await new Promise<void>((resolve) => {
          answer = resolve
        })
        return HttpResponse.json(walletOf())
      }),
    )
    renderLink()

    expect(await link()).toHaveTextContent(NAME)
    expect(await link()).not.toHaveTextContent(EMAIL)
    expect(await link()).not.toHaveTextContent('Test Customer')
    expect(await link()).not.toHaveTextContent(CZK)
    await waitFor(() => {
      answer()
      expect(screen.getByRole('link', { name: /^Account/ })).toHaveTextContent(figure(124000))
    })
  })

  it('falls back to the sign-in e-mail for a profile with no name', async () => {
    server.use(meHandler(() => ({ ...customerMe, profile: { ...customerProfile, firstName: '', lastName: '' } })))
    renderLink()

    expect(await screen.findByText(EMAIL)).toBeInTheDocument()
    expect(await link()).toHaveTextContent(EMAIL.charAt(0).toLocaleUpperCase())
  })

  it('shows an empty wallet as its zero figure, not as nothing', async () => {
    walletReturns(0)
    renderLink()

    await waitFor(async () => {
      expect(await link()).toHaveTextContent(figure(0))
    })
  })

  it('fits a five-digit balance beside a long name, which truncates', async () => {
    const longName = 'Nováková-Svobodová Dlouhá-Procházková'
    server.use(meHandler(() => ({ ...customerMe, profile: { ...customerProfile, lastName: longName } })))
    walletReturns(1234000)
    renderLink()

    await waitFor(async () => {
      expect(await link()).toHaveTextContent(figure(1234000))
    })
    expect(screen.getByText(`Jana ${longName}`)).toHaveStyle({ textOverflow: 'ellipsis', whiteSpace: 'nowrap' })
  })

  it('shows no figure and no error when the read fails', async () => {
    const read = vi.fn()
    server.use(
      http.get(WALLET_URL, () => {
        read()
        return HttpResponse.json({ code: 'PROFILE_NOT_FOUND' }, { status: 409 })
      }),
    )
    renderLink()

    await waitFor(() => {
      expect(read).toHaveBeenCalledOnce()
    })
    expect(await link()).toHaveTextContent(NAME)
    expect(await link()).not.toHaveTextContent(CZK)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('follows the wallet query when it is refreshed', async () => {
    const { queryClient } = renderLink()
    await waitFor(async () => {
      expect(await link()).toHaveTextContent(figure(124000))
    })

    walletReturns(50000)
    await queryClient.invalidateQueries({ queryKey: getWalletGetWalletQueryKey() })

    await waitFor(async () => {
      expect(await link()).toHaveTextContent(figure(50000))
    })
  })

  it('never reads the wallet on a phone', async () => {
    vi.restoreAllMocks()
    mockViewport('phone')
    const read = vi.fn()
    server.use(
      http.get(WALLET_URL, () => {
        read()
        return HttpResponse.json(walletOf())
      }),
    )
    renderLink()

    await link()
    expect(read).not.toHaveBeenCalled()
  })

  it('renders nothing and reads nothing for staff without a profile here, and stays for staff who have one', async () => {
    const read = vi.fn()
    server.use(
      meHandler(() => staffMe('reception')),
      http.get(WALLET_URL, () => {
        read()
        return HttpResponse.json(walletOf())
      }),
    )
    const { queryClient, unmount } = renderLink(
      <>
        <p>Page</p>
        <AccountLink />
      </>,
    )
    await waitFor(() => {
      expect(queryClient.isFetching()).toBe(0)
    })
    expect(screen.queryByRole('link', { name: /^Account/ })).not.toBeInTheDocument()
    expect(read).not.toHaveBeenCalled()
    unmount()

    server.use(meHandler(() => ({ ...staffMe('reception'), profile: customerProfile })))
    renderLink()
    expect(await link()).toBeInTheDocument()
  })

  it('is a plain link to the profile, current there', async () => {
    renderLink(<AccountLink />)
    const entry = await link()
    expect(entry).toHaveAttribute('href', PROFILE_ROUTE)
    expect(entry).toHaveTextContent(NAME)
    expect(entry).not.toHaveAttribute('aria-haspopup')
    expect(entry).not.toHaveAttribute('aria-current')
    expect(entry.querySelector('svg')).toBeNull()

    await userEvent.setup().click(entry)

    expect(await screen.findByText('Profile page')).toBeInTheDocument()
    expect(await link()).toHaveAttribute('aria-current', 'page')
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  })

  it('has no figure and asks for no wallet with Kredit off (G-CM6)', async () => {
    const asked = vi.fn()
    server.use(
      http.get(WALLET_URL, () => {
        asked()
        return HttpResponse.json(walletOf())
      }),
    )
    renderWithProviders(<AccountLink />, { centre: stenaCentre })

    expect(await link()).toHaveTextContent(NAME)
    expect(await link()).not.toHaveTextContent(CZK)
    expect(asked).not.toHaveBeenCalled()
  })
})
