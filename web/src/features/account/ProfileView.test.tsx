import { Route, Routes } from 'react-router'
import { screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { getMeGetQueryKey } from 'src/api/endpoints/me/me'
import { CustomerLayout } from 'src/app/CustomerLayout'
import {
  customerMe,
  customerProfile,
  marketingFailsHandler,
  marketingHandler,
  meHandler,
  updateProfileFailsHandler,
  updateProfileHandler,
} from 'src/test/mocks/me.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'
import { signOutAndExpectCleared } from 'src/test/signOut'

import { ProfileView } from './ProfileView'

import type { MeDto, MyProfileDto } from 'src/api/model'

const renderProfile = (profile: MyProfileDto = { ...customerProfile, language: 'en' }) => {
  let me: MeDto = { ...customerMe, profile }
  server.use(meHandler(() => me))
  const user = userEvent.setup()
  // Inside the customer shell, which applies the profile language whenever /me answers.
  const view = renderWithProviders(
    <Routes>
      <Route element={<CustomerLayout />}>
        <Route path="*" element={<ProfileView />} />
      </Route>
    </Routes>,
  )
  const setMe = (next: MeDto) => {
    me = next
  }
  const rereadMe = () => view.queryClient.invalidateQueries({ queryKey: getMeGetQueryKey() })
  return { user, setMe, rereadMe, ...view }
}

// A slow api: every request waits until `open`.
const slowApi = () => {
  let open!: () => void
  const opened = new Promise<void>((resolve) => {
    open = resolve
  })
  return { hold: () => opened, open }
}

describe('ProfileView', () => {
  it('shows the profile at this centre', async () => {
    renderProfile()

    expect(await screen.findByText('Jana Nováková')).toBeInTheDocument()
    expect(screen.getByText('test-customer@example.com · +420 604 123 456')).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: 'English' })).toBeChecked()
    expect(screen.getByRole('switch', { name: 'News and offers from the centre' })).not.toBeChecked()
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeInTheDocument()
  })

  it('switches the language at once, remembers it on the device and stores it in the profile', async () => {
    let body: unknown
    server.use(
      updateProfileHandler((received) => {
        body = received
      }),
    )
    const { user } = renderProfile()

    await user.click(await screen.findByRole('radio', { name: 'Čeština' }))

    expect(await screen.findByRole('heading', { name: 'Profil' })).toBeInTheDocument()
    expect(window.localStorage.getItem('bts-language')).toBe('cs')
    expect(document.documentElement.lang).toBe('cs')
    await waitFor(() => {
      expect(body).toEqual({ language: 'cs' })
    })
  })

  it('follows every language tap at once while the api is slow and ends on the last choice', async () => {
    const bodies: unknown[] = []
    const api = slowApi()
    server.use(updateProfileHandler((body) => bodies.push(body), api.hold))
    const { user, rereadMe } = renderProfile()

    await user.click(await screen.findByRole('radio', { name: 'Čeština' }))
    expect(screen.getByRole('heading', { name: 'Profil' })).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: 'English' })).toBeEnabled()

    // A /me re-read that still carries the old language must not take the choice back.
    await rereadMe()
    expect(screen.getByRole('radio', { name: 'Čeština' })).toBeChecked()

    await user.click(screen.getByRole('radio', { name: 'English' }))
    expect(screen.getByRole('heading', { name: 'Profile' })).toBeInTheDocument()
    await user.click(screen.getByRole('radio', { name: 'Čeština' }))
    expect(screen.getByRole('heading', { name: 'Profil' })).toBeInTheDocument()
    expect(bodies).toEqual([{ language: 'cs' }])

    api.open()

    await waitFor(() => {
      expect(bodies).toEqual([{ language: 'cs' }, { language: 'en' }, { language: 'cs' }])
    })
    await rereadMe()
    expect(screen.getByRole('radio', { name: 'Čeština' })).toBeChecked()
    expect(window.localStorage.getItem('bts-language')).toBe('cs')
    expect(document.documentElement.lang).toBe('cs')
  })

  it('takes the language back and says so when the api refuses it', async () => {
    server.use(updateProfileFailsHandler('INTERNAL'))
    const { user } = renderProfile()

    await user.click(await screen.findByRole('radio', { name: 'Čeština' }))

    expect(await screen.findByText('Something went wrong.')).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: 'English' })).toBeChecked()
    expect(screen.getByRole('heading', { name: 'Profile' })).toBeInTheDocument()
    expect(window.localStorage.getItem('bts-language')).toBe('en')
    expect(document.documentElement.lang).toBe('en')
  })

  it('follows every marketing tap at once while the api is slow and ends on the last one', async () => {
    const bodies: unknown[] = []
    const api = slowApi()
    server.use(marketingHandler((body) => bodies.push(body), api.hold))
    const { user, setMe, rereadMe } = renderProfile()
    const marketing = await screen.findByRole('switch', { name: 'News and offers from the centre' })

    await user.click(marketing)
    expect(marketing).toBeChecked()
    expect(marketing).toBeEnabled()

    // A /me re-read that still carries the old consent must not flip the switch back.
    await rereadMe()
    expect(marketing).toBeChecked()

    await user.click(marketing)
    expect(marketing).not.toBeChecked()
    await user.click(marketing)
    expect(marketing).toBeChecked()
    expect(bodies).toEqual([{ granted: true }])

    setMe({ ...customerMe, profile: { ...customerProfile, language: 'en', marketingConsent: true } })
    api.open()

    await waitFor(() => {
      expect(bodies).toEqual([{ granted: true }, { granted: false }, { granted: true }])
    })
    expect(marketing).toBeChecked()
    await rereadMe()
    expect(marketing).toBeChecked()
  })

  it('grants the marketing consent from the switch', async () => {
    let body: unknown
    server.use(
      marketingHandler((received) => {
        body = received
      }),
    )
    const { user } = renderProfile()

    await user.click(await screen.findByRole('switch', { name: 'News and offers from the centre' }))

    await waitFor(() => {
      expect(body).toEqual({ granted: true })
    })
  })

  it('signs out and clears the cached data first', async () => {
    const { user, auth, queryClient } = renderProfile()
    await screen.findByText('Jana Nováková')

    await signOutAndExpectCleared(user, auth, queryClient)
  })

  it('moves the appearance with the arrow keys, one tab stop for the group', async () => {
    const { user } = renderProfile()
    const system = await screen.findByRole('radio', { name: 'System' })
    expect(screen.getByRole('radio', { name: 'Light' })).toHaveAttribute('tabindex', '-1')

    system.focus()
    await user.keyboard('{ArrowRight}')

    expect(screen.getByRole('radio', { name: 'Light' })).toBeChecked()
    expect(screen.getByRole('radio', { name: 'Light' })).toHaveFocus()
  })

  it('flips the marketing switch at once and keeps it when the api fails', async () => {
    server.use(marketingFailsHandler)
    const { user } = renderProfile()
    const marketing = await screen.findByRole('switch', { name: 'News and offers from the centre' })

    await user.click(marketing)

    expect(await screen.findByText('Something went wrong.')).toBeInTheDocument()
    expect(marketing).not.toBeChecked()
  })

  describe('edit dialog', () => {
    const openDialog = async (user: ReturnType<typeof userEvent.setup>) => {
      await user.click(await screen.findByRole('button', { name: 'Edit details' }))
      return screen.getByRole('dialog', { name: 'Edit details' })
    }

    it('requires the names', async () => {
      const { user } = renderProfile()
      const dialog = await openDialog(user)

      await user.clear(within(dialog).getByRole('textbox', { name: 'Last name' }))
      await user.click(within(dialog).getByRole('button', { name: 'Save' }))

      expect(await within(dialog).findByText('This field is required.')).toBeInTheDocument()
    })

    it('saves the name and phone, confirms and shows the new values', async () => {
      let body: unknown
      server.use(
        updateProfileHandler((received) => {
          body = received
        }),
      )
      const { user, setMe } = renderProfile()
      const dialog = await openDialog(user)
      const phone = within(dialog).getByRole('textbox', { name: 'Phone' })
      await user.clear(phone)
      setMe({ ...customerMe, profile: { ...customerProfile, language: 'en', phone: null } })

      await user.click(within(dialog).getByRole('button', { name: 'Save' }))

      expect(await screen.findByText('Your details are saved.')).toBeInTheDocument()
      expect(body).toEqual({ firstName: 'Jana', lastName: 'Nováková', phone: null })
      expect(await screen.findByText('test-customer@example.com')).toBeInTheDocument()
    })

    it('shows the api error copy and keeps the dialog open', async () => {
      server.use(updateProfileFailsHandler('INVALID_PHONE'))
      const { user } = renderProfile()
      const dialog = await openDialog(user)

      await user.click(within(dialog).getByRole('button', { name: 'Save' }))

      expect(await within(dialog).findByText('The phone number is not valid.')).toBeInTheDocument()
      expect(within(dialog).getByRole('textbox', { name: 'Phone' })).toHaveAttribute('aria-invalid', 'true')
    })
  })
})
