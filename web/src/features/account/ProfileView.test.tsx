import { screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import {
  customerMe,
  customerProfile,
  marketingHandler,
  meHandler,
  updateProfileFailsHandler,
  updateProfileHandler,
} from 'src/test/mocks/me.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'

import { ProfileView } from './ProfileView'

import type { MeDto, MyProfileDto } from 'src/api/model'

const renderProfile = (profile: MyProfileDto = { ...customerProfile, language: 'en' }) => {
  let me: MeDto = { ...customerMe, profile }
  server.use(meHandler(() => me))
  const user = userEvent.setup()
  const view = renderWithProviders(<ProfileView />)
  const setMe = (next: MeDto) => {
    me = next
  }
  return { user, setMe, ...view }
}

describe('ProfileView', () => {
  it('shows the profile at this centre', async () => {
    renderProfile()

    expect(await screen.findByText('Jana Nováková')).toBeInTheDocument()
    expect(screen.getByText('test-customer@example.com · +420 604 123 456')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'English' })).toHaveAttribute('aria-pressed', 'true')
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

    await user.click(await screen.findByRole('button', { name: 'Čeština' }))

    expect(await screen.findByRole('heading', { name: 'Profil' })).toBeInTheDocument()
    expect(window.localStorage.getItem('bts-language')).toBe('cs')
    expect(document.documentElement.lang).toBe('cs')
    await waitFor(() => {
      expect(body).toEqual({ language: 'cs' })
    })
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

  it('signs out', async () => {
    const { user, auth } = renderProfile()

    await user.click(await screen.findByRole('button', { name: 'Sign out' }))

    expect(auth.signoutRedirect).toHaveBeenCalledOnce()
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

      expect(await screen.findByText('The phone number is not valid.')).toBeInTheDocument()
      expect(screen.getByRole('dialog', { name: 'Edit details' })).toBeInTheDocument()
    })
  })
})
