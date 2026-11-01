import { Route, Routes } from 'react-router'
import { http, HttpResponse } from 'msw'
import { screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { getWalletGetWalletQueryKey } from 'src/api/endpoints/credit/credit'
import { ProfileSettings } from 'src/features/account/ProfileSettings'
import { customerMe, customerProfile, meHandler, staffMe } from 'src/test/mocks/me.mock'
import { walletOf } from 'src/test/mocks/wallet.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'
import { mockViewport } from 'src/test/viewport'
import { formatMoney } from 'src/utils/money'

import { AccountMenu } from './AccountMenu'
import { PROFILE_ROUTE } from './routes'

const EMAIL = 'jana.novakova-svobodova.dlouhy.email@example.cz'
const CZK = /CZK|Kč/
const figure = (minor: number) => formatMoney(minor, 'CZK', 'en').replace(/\s/gu, ' ')
const WALLET_URL = 'http://localhost/api/me/wallet'
const PROFILE_URL = 'http://localhost/api/me/profile'

const walletReturns = (balanceMinor: number) => {
  server.use(
    http.get(WALLET_URL, ({ request }) => {
      expect(request.headers.get('Authorization')).toMatch(/^Bearer /)
      return HttpResponse.json(walletOf({ balanceMinor, availableMinor: balanceMinor }))
    }),
  )
}

const renderMenu = (children = <AccountMenu placement="bar" />) =>
  renderWithProviders(
    <Routes>
      <Route path="/" element={children} />
      <Route path={PROFILE_ROUTE} element={<p>Profile page</p>} />
    </Routes>,
    { route: '/' },
  )

const button = () => screen.findByRole('button', { name: /^Account/ })
const openMenu = async () => {
  const user = userEvent.setup()
  await user.click(await button())
  return { user, menu: await screen.findByRole('menu', { name: 'Account' }) }
}

describe('AccountMenu', () => {
  beforeEach(() => {
    window.localStorage.clear()
    mockViewport('desktop')
    server.use(meHandler(() => ({ ...customerMe, account: { ...customerMe.account, email: EMAIL } })))
    walletReturns(124000)
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  describe('the button', () => {
    it('shows the e-mail at once and the credit from the server when it is ready', async () => {
      let answer: () => void = () => undefined
      server.use(
        http.get(WALLET_URL, async () => {
          await new Promise<void>((resolve) => {
            answer = resolve
          })
          return HttpResponse.json(walletOf())
        }),
      )
      renderMenu()

      expect(await button()).toHaveTextContent(EMAIL)
      expect(await button()).not.toHaveTextContent(CZK)
      await waitFor(() => {
        answer()
        expect(screen.getByRole('button', { name: /^Account/ })).toHaveTextContent(figure(124000))
      })
    })

    it('shows an empty wallet as its zero figure, not as nothing', async () => {
      walletReturns(0)
      renderMenu()

      await waitFor(async () => {
        expect(await button()).toHaveTextContent(figure(0))
      })
    })

    it('fits a five-digit balance beside a long e-mail, the whole e-mail kept for the menu', async () => {
      walletReturns(1234000)
      renderMenu()

      await waitFor(async () => {
        expect(await button()).toHaveTextContent(figure(1234000))
      })
      expect(screen.getByText(EMAIL)).toHaveStyle({ textOverflow: 'ellipsis', whiteSpace: 'nowrap' })
    })

    it('shows no figure and no error when the read fails', async () => {
      const read = vi.fn()
      server.use(
        http.get(WALLET_URL, () => {
          read()
          return HttpResponse.json({ code: 'PROFILE_NOT_FOUND' }, { status: 409 })
        }),
      )
      renderMenu()

      await waitFor(() => {
        expect(read).toHaveBeenCalledOnce()
      })
      expect(await button()).toHaveTextContent(EMAIL)
      expect(await button()).not.toHaveTextContent(CZK)
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    })

    it('follows the wallet query when it is refreshed', async () => {
      const { queryClient } = renderMenu()
      await waitFor(async () => {
        expect(await button()).toHaveTextContent(figure(124000))
      })

      walletReturns(50000)
      await queryClient.invalidateQueries({ queryKey: getWalletGetWalletQueryKey() })

      await waitFor(async () => {
        expect(await button()).toHaveTextContent(figure(50000))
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
      renderMenu()

      await screen.findByRole('button', { name: /^Account/ })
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
      const { queryClient, unmount } = renderMenu(
        <>
          <p>Page</p>
          <AccountMenu placement="bar" />
        </>,
      )
      await waitFor(() => {
        expect(queryClient.isFetching()).toBe(0)
      })
      expect(screen.queryByRole('button', { name: /^Account/ })).not.toBeInTheDocument()
      expect(read).not.toHaveBeenCalled()
      unmount()

      server.use(meHandler(() => ({ ...staffMe('reception'), profile: customerProfile })))
      renderMenu()
      expect(await button()).toBeInTheDocument()
    })
  })

  describe('the menu', () => {
    it('opens with the e-mail, the choices and the link, and states it on the button', async () => {
      renderMenu()
      expect(await button()).toHaveAttribute('aria-expanded', 'false')
      expect(await button()).toHaveAttribute('aria-haspopup', 'menu')

      const { menu } = await openMenu()

      expect(screen.getByRole('button', { name: /^Account/, hidden: true })).toHaveAttribute('aria-expanded', 'true')
      expect(within(menu).getByText(EMAIL)).toBeInTheDocument()
      expect(within(menu).getByRole('group', { name: 'Theme' })).toBeInTheDocument()
      expect(within(menu).getByRole('group', { name: 'Language' })).toBeInTheDocument()
      expect(within(menu).getByRole('menuitem', { name: 'Profile settings' })).toHaveAttribute('href', PROFILE_ROUTE)
      expect(within(menu).queryByText('Sign out')).not.toBeInTheDocument()
    })

    it('closes on Esc and gives the focus back to the button', async () => {
      renderMenu()
      const { user } = await openMenu()

      await user.keyboard('{Escape}')

      await waitFor(() => {
        expect(screen.queryByRole('menu')).not.toBeInTheDocument()
      })
      expect(await button()).toHaveFocus()
      expect(await button()).toHaveAttribute('aria-expanded', 'false')
    })

    it('closes on a click outside', async () => {
      renderMenu()
      const { user, menu } = await openMenu()

      const backdrop = menu.closest('.MuiPopover-root')?.querySelector('.MuiBackdrop-root')
      await user.click(backdrop ?? document.body)

      await waitFor(() => {
        expect(screen.queryByRole('menu')).not.toBeInTheDocument()
      })
    })

    it('reaches every item with the arrow keys, around the ends, opened from the keyboard on the first one', async () => {
      renderMenu()
      const user = userEvent.setup()
      ;(await button()).focus()
      await user.keyboard('{Enter}')
      const menu = await screen.findByRole('menu', { name: 'Account' })
      const items = [
        ...within(menu).getAllByRole('menuitemradio'),
        within(menu).getByRole('menuitem', { name: 'Profile settings' }),
      ]
      expect(items).toHaveLength(6)
      expect(items[0]).toHaveFocus()

      await user.keyboard('{ArrowDown}')
      expect(items[1]).toHaveFocus()
      await user.keyboard('{ArrowLeft}{ArrowLeft}')
      expect(items[5]).toHaveFocus()
      await user.keyboard('{Home}')
      expect(items[0]).toHaveFocus()
      await user.keyboard('{End}')
      expect(items[5]).toHaveFocus()
      await user.keyboard('{Shift>}{Tab}{/Shift}')
      expect(items[4]).toHaveFocus()
    })

    it('opened with the pointer, holds the focus on the menu and takes the arrows from there', async () => {
      renderMenu()
      const { user, menu } = await openMenu()
      const items = within(menu).getAllByRole('menuitemradio')
      expect(menu).toHaveFocus()

      await user.keyboard('{ArrowDown}')
      expect(items[0]).toHaveFocus()
    })

    it('applies the theme at once and Profil shows it, both ways', async () => {
      renderMenu(
        <>
          <AccountMenu placement="bar" />
          <ProfileSettings />
        </>,
      )
      const { user, menu } = await openMenu()
      await user.click(within(menu).getByRole('menuitemradio', { name: 'Dark' }))

      expect(within(menu).getByRole('menuitemradio', { name: 'Dark' })).toHaveAttribute('aria-checked', 'true')
      expect(screen.getByRole('radio', { name: 'Dark', hidden: true })).toHaveAttribute('aria-checked', 'true')

      await user.keyboard('{Escape}')
      await waitFor(() => {
        expect(screen.queryByRole('menu')).not.toBeInTheDocument()
      })
      await user.click(screen.getByRole('radio', { name: 'Light' }))
      await user.click(await button())
      expect(await screen.findByRole('menuitemradio', { name: 'Light' })).toHaveAttribute('aria-checked', 'true')
    })

    it('applies the language at once, saves it to the profile, and Profil shows it', async () => {
      const saved = vi.fn()
      server.use(
        http.patch(PROFILE_URL, async ({ request }) => {
          saved(await request.json())
          return HttpResponse.json({ ...customerProfile, language: 'cs' })
        }),
      )
      renderMenu(
        <>
          <AccountMenu placement="bar" />
          <ProfileSettings />
        </>,
      )
      const { user, menu } = await openMenu()
      await user.click(within(menu).getByRole('menuitemradio', { name: 'Čeština' }))

      expect(await within(menu).findByRole('menuitem', { name: 'Nastavení profilu' })).toBeInTheDocument()
      expect(screen.getByRole('radio', { name: 'Čeština', hidden: true })).toHaveAttribute('aria-checked', 'true')
      await waitFor(() => {
        expect(saved).toHaveBeenCalledWith({ language: 'cs' })
      })
    })

    it('follows its link, closing on the way', async () => {
      renderMenu()
      const { user, menu } = await openMenu()

      await user.click(within(menu).getByRole('menuitem', { name: 'Profile settings' }))

      expect(await screen.findByText('Profile page')).toBeInTheDocument()
      await waitFor(() => {
        expect(screen.queryByRole('menu')).not.toBeInTheDocument()
      })
    })
  })
})
