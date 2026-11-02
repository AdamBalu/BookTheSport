import { Route, Routes } from 'react-router'
import { screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { getMeGetQueryKey } from 'src/api/endpoints/me/me'
import { CustomerLayout } from 'src/app/CustomerLayout'
import { jihCentre, stenaCentre } from 'src/test/fixtures/centre-context'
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

const studenti = {
  groupId: 'b1000000-0000-4000-8000-000000000001',
  groupName: 'Studenti',
  validUntil: '2027-06-30',
  expired: false,
}

const VALID_NOTE = 'ověřeno na recepci · ceny pro tuto skupinu platí automaticky'
const EXPIRING_NOTE = 'platnost brzy skončí · lze obnovit na recepci'

describe('ProfileView document status', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    // Still 31 October in UTC, already 1 November on the centre's calendar.
    vi.setSystemTime(new Date('2026-10-31T23:30:00Z'))
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  const renderStatuses = (documentStatuses: MyProfileDto['documentStatuses'], language: 'cs' | 'en' = 'cs') =>
    renderProfile({ ...customerProfile, language, documentStatuses })

  it('names the group and its end date, verified at the desk', async () => {
    renderStatuses([studenti])

    expect(await screen.findByText('Skupina Studenti do 30. 6. 2027')).toBeInTheDocument()
    expect(screen.getByText(VALID_NOTE)).toBeInTheDocument()
    expect(screen.queryByText(EXPIRING_NOTE)).not.toBeInTheDocument()
  })

  it('shows one row per status, in the order the api gives', async () => {
    renderStatuses([studenti, { ...studenti, groupId: 'b1000000-0000-4000-8000-000000000009', groupName: 'ZTP' }])

    const first = await screen.findByText('Skupina Studenti do 30. 6. 2027')
    const second = screen.getByText('Skupina ZTP do 30. 6. 2027')
    expect(first.compareDocumentPosition(second)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  })

  it('writes the same row in English', async () => {
    renderStatuses([studenti], 'en')

    expect(await screen.findByText('Studenti group until 30/06/2027')).toBeInTheDocument()
    expect(screen.getByText('verified at reception · prices for this group apply automatically')).toBeInTheDocument()
  })

  it('warns from 14 days before the end, counted on the centre calendar', async () => {
    renderStatuses([{ ...studenti, validUntil: '2026-11-15' }])

    expect(await screen.findByText('Skupina Studenti do 15. 11. 2026')).toBeInTheDocument()
    expect(screen.getByText(EXPIRING_NOTE)).toBeInTheDocument()
  })

  it('does not warn 15 days before the end', async () => {
    renderStatuses([{ ...studenti, validUntil: '2026-11-16' }])

    expect(await screen.findByText('Skupina Studenti do 16. 11. 2026')).toBeInTheDocument()
    expect(screen.getByText(VALID_NOTE)).toBeInTheDocument()
  })

  it('still counts the last day as valid, ending soon', async () => {
    renderStatuses([{ ...studenti, validUntil: '2026-11-01' }])

    expect(await screen.findByText('Skupina Studenti do 1. 11. 2026')).toBeInTheDocument()
    expect(screen.getByText(EXPIRING_NOTE)).toBeInTheDocument()
  })

  it('shows an ended status muted, with where to renew it', async () => {
    renderStatuses([{ ...studenti, validUntil: '2026-09-30', expired: true }])

    expect(await screen.findByText('Skupina Studenti · platnost skončila 30. 9. 2026')).toBeInTheDocument()
    expect(screen.getByText('lze obnovit na recepci')).toBeInTheDocument()
    expect(screen.queryByText(VALID_NOTE)).not.toBeInTheDocument()
  })

  it('shows the group name alone when the status has no end', async () => {
    renderStatuses([{ ...studenti, validUntil: null }])

    expect(await screen.findByText('Studenti')).toBeInTheDocument()
    expect(screen.getByText(VALID_NOTE)).toBeInTheDocument()
  })

  it('shows no row without a status', async () => {
    renderStatuses([])

    expect(await within(screen.getByRole('main', { hidden: true })).findByText('Jana Nováková')).toBeInTheDocument()
    expect(screen.queryByText(/Studenti/)).not.toBeInTheDocument()
    expect(screen.queryByText(/recepci/)).not.toBeInTheDocument()
  })
})

describe('ProfileView', () => {
  it('shows the profile at this centre', async () => {
    renderProfile()

    expect(await within(screen.getByRole('main', { hidden: true })).findByText('Jana Nováková')).toBeInTheDocument()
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
    await within(screen.getByRole('main', { hidden: true })).findByText('Jana Nováková')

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

  describe('with modules off', () => {
    const CAPTION = 'Student status is verified at reception.'
    const renderAt = (centre: typeof jihCentre, documentStatuses: MyProfileDto['documentStatuses'] = []) => {
      server.use(
        meHandler(() => ({ ...customerMe, profile: { ...customerProfile, language: 'en', documentStatuses } })),
      )
      renderWithProviders(<ProfileView />, { centre })
    }
    const status: MyProfileDto['documentStatuses'][number] = {
      groupId: 'ca7a0000-0000-4000-8000-000000000099',
      groupName: 'Students',
      validUntil: '2099-09-30',
      expired: false,
    }

    it('Rezervace off: no reminder row, and marketing stays', async () => {
      renderAt(stenaCentre)

      expect(await screen.findByRole('switch', { name: /marketing|offers|news/iu })).toBeInTheDocument()
      expect(screen.queryByRole('switch', { name: /^Reminder/u })).not.toBeInTheDocument()
    })

    it('Student status off: no status row, whatever the profile carries, and no caption', async () => {
      renderAt(
        {
          ...stenaCentre,
          modules: { ...stenaCentre.modules, studentStatus: false },
          offers: { ...stenaCentre.offers, documentGroup: false },
        },
        [status],
      )

      await screen.findByRole('heading', { name: 'Profile' })
      expect(screen.queryByText(/Students/u)).not.toBeInTheDocument()
      expect(screen.queryByText(CAPTION)).not.toBeInTheDocument()
    })

    it('Student status on with none, Rezervace off: the caption', async () => {
      renderAt(stenaCentre)

      expect(await screen.findByText(CAPTION)).toBeInTheDocument()
    })

    it('holding a status: the row and no caption', async () => {
      renderAt(stenaCentre, [status])

      expect(await screen.findByText(/Students/u)).toBeInTheDocument()
      expect(screen.queryByText(CAPTION)).not.toBeInTheDocument()
    })

    it('every module on: nothing new, as today', async () => {
      renderAt(jihCentre)

      expect(await screen.findByRole('switch', { name: /^Reminder/u })).toBeInTheDocument()
      expect(screen.queryByText(CAPTION)).not.toBeInTheDocument()
    })
  })

  describe('the reminder row', () => {
    const REMINDER = 'Reminder 24 h before a booking'

    it('shows the centre lead above marketing and saves the toggle', async () => {
      const bodies: unknown[] = []
      server.use(updateProfileHandler((body) => bodies.push(body)))
      const { user } = renderProfile()
      const reminder = await screen.findByRole('switch', { name: REMINDER })
      const marketing = screen.getByRole('switch', { name: 'News and offers from the centre' })

      expect(reminder.compareDocumentPosition(marketing)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
      expect(reminder).toBeChecked()
      await user.click(reminder)

      expect(reminder).not.toBeChecked()
      await waitFor(() => {
        expect(bodies).toEqual([{ reminderEmails: false }])
      })
    })

    it('names the lead the centre set', async () => {
      renderProfile({ ...customerProfile, language: 'en', reminderLeadHours: 48 })

      expect(await screen.findByRole('switch', { name: 'Reminder 48 h before a booking' })).toBeInTheDocument()
    })

    it('goes back when the save fails', async () => {
      server.use(updateProfileFailsHandler('VALIDATION_FAILED'))
      const { user } = renderProfile()
      const reminder = await screen.findByRole('switch', { name: REMINDER })

      await user.click(reminder)

      await waitFor(() => {
        expect(reminder).toBeChecked()
      })
    })

    it('is hidden when the centre sends no reminders', async () => {
      renderProfile({ ...customerProfile, language: 'en', reminderLeadHours: 0 })

      await screen.findByRole('switch', { name: 'News and offers from the centre' })
      expect(screen.queryByRole('switch', { name: /^Reminder/ })).not.toBeInTheDocument()
    })

    it('has a 44 px target', async () => {
      renderProfile()
      const reminder = await screen.findByRole('switch', { name: REMINDER })

      expect(reminder.closest('.MuiSwitch-root')).toHaveStyle({ height: '44px' })
    })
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
      expect(
        await within(screen.getByRole('main', { hidden: true })).findByText('test-customer@example.com'),
      ).toBeInTheDocument()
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
