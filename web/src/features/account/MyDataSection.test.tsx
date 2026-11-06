import { Route, Routes, useLocation } from 'react-router'
import { screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { HOME_ROUTE, MY_BOOKINGS_ROUTE, PROFILE_ROUTE } from 'src/app/routes'
import { useSessionStore } from 'src/auth/session.store'
import { stenaCentre } from 'src/test/fixtures/centre-context'
import {
  dataExportFailsHandler,
  dataExportHandler,
  deleteAccountHandler,
  deleteProfileHandler,
  deleteProfileUnreachableHandler,
  erasurePreview,
  erasurePreviewFailsHandler,
  erasurePreviewHandler,
  erasureResult,
  jihErasureCentre,
  severErasureCentre,
} from 'src/test/mocks/erasure.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'
import { mockViewport } from 'src/test/viewport'

import { CentreBlockers } from './DeleteAccountBlockers'
import { ErasureDoneToast } from './ErasureDoneToast'
import { MyDataSection } from './MyDataSection'

import type { ErasurePreviewDto } from 'src/api/model'

const CENTRE_ACTION = 'Delete account at this centre'
const EVERYWHERE_ACTION = 'Delete everywhere'
const CENTRE_TITLE = 'Delete account at this centre?'
const EVERYWHERE_TITLE = 'Delete account everywhere?'
const SIGN_IN_AGAIN = 'Sign in again'

const Where = () => {
  const { pathname, search } = useLocation()
  return <p data-testid="where">{`${pathname}${search}`}</p>
}

const renderSection = (route = PROFILE_ROUTE) => {
  const user = userEvent.setup()
  const view = renderWithProviders(
    <>
      <Where />
      <Routes>
        <Route path={PROFILE_ROUTE} element={<MyDataSection />} />
        <Route path={HOME_ROUTE} element={<ErasureDoneToast />} />
        <Route path={MY_BOOKINGS_ROUTE} element={<p>My bookings page</p>} />
      </Routes>
    </>,
    { route },
  )
  return { user, ...view }
}

const openDialog = async (preview: ErasurePreviewDto, action = CENTRE_ACTION, title = CENTRE_TITLE) => {
  server.use(erasurePreviewHandler(() => preview))
  const view = renderSection()
  await view.user.click(screen.getByRole('button', { name: action }))
  const dialog = await screen.findByRole('dialog', { name: title })
  await within(dialog).findAllByText(/cannot be undone/)
  return { ...view, dialog }
}

beforeEach(() => {
  mockViewport('desktop')
  window.sessionStorage.clear()
  useSessionStore.getState().reset()
})

describe('MyDataSection with Rezervace off', () => {
  it('names an upcoming booking with no link to the bookings', () => {
    renderWithProviders(
      <CentreBlockers centre={{ ...jihErasureCentre, upcomingBookings: 1, blockers: ['upcoming_booking'] }} />,
      { centre: stenaCentre },
    )

    expect(screen.queryByRole('link', { name: 'My bookings' })).not.toBeInTheDocument()
  })
})

describe('MyDataSection', () => {
  it('lists the copy, the sign-out, both deletions and what stays', () => {
    renderSection()

    for (const name of ['Download my data', 'Sign out', CENTRE_ACTION, EVERYWHERE_ACTION])
      expect(screen.getByRole('button', { name })).toBeInTheDocument()
    expect(screen.getByText(/The downloaded file holds this centre's data/)).toBeInTheDocument()
  })

  it('saves the copy under the centre name, with a loader while it runs', async () => {
    let open!: () => void
    const opened = new Promise<void>((resolve) => {
      open = resolve
    })
    server.use(dataExportHandler(() => opened))
    const createObjectURL = vi.fn((_: Blob) => 'blob:copy')
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() }))
    let saved = ''
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      saved = this.download
    })
    const { user } = renderSection()
    const row = screen.getByRole('button', { name: 'Download my data' })

    await user.click(row)
    expect(row).toHaveAttribute('aria-busy', 'true')
    expect(within(row).getByRole('status')).toHaveTextContent('Saving…')
    expect(within(row).queryByRole('button', { hidden: true })).not.toBeInTheDocument()
    open()

    await waitFor(() => {
      expect(saved).toBe('book-a-sport-data-jih.json')
    })
    await waitFor(() => {
      expect(row).toHaveAttribute('aria-busy', 'false')
    })
    click.mockRestore()
    vi.unstubAllGlobals()
  })

  it('says so when the copy fails, and the row is ready again', async () => {
    server.use(dataExportFailsHandler())
    const { user } = renderSection()
    const row = screen.getByRole('button', { name: 'Download my data' })

    await user.click(row)

    expect(await screen.findByText('The download failed. Please try again.')).toBeInTheDocument()
    expect(row).toHaveAttribute('aria-busy', 'false')
  })
})

describe('DeleteAccountDialog', () => {
  it.each([
    ['removed', 'Your sign-in goes too.'],
    ['kept_other_profiles', 'Your sign-in stays, because you also have a profile at another centre.'],
    ['kept_staff', 'Your sign-in stays, because you have a staff role at a centre.'],
    ['kept_platform_admin', 'Your sign-in stays, because you have access to the platform administration.'],
  ] as const)('tells what becomes of the login: %s', async (loginAfterThisCentre, line) => {
    const { dialog } = await openDialog(erasurePreview({ loginAfterThisCentre }))

    expect(within(dialog).getByText(line)).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Delete' })).toBeEnabled()
  })

  it('reads the login of "everywhere" and lists every centre, this one marked', async () => {
    const { dialog } = await openDialog(
      erasurePreview({
        centres: [jihErasureCentre, severErasureCentre],
        loginAfterThisCentre: 'kept_other_profiles',
        loginAfterEverywhere: 'removed',
      }),
      EVERYWHERE_ACTION,
      EVERYWHERE_TITLE,
    )

    expect(within(dialog).getByText('Sportcentrum Jih')).toBeInTheDocument()
    expect(within(dialog).getByText('this centre')).toBeInTheDocument()
    expect(within(dialog).getByText('Fit Aréna Sever')).toBeInTheDocument()
    expect(within(dialog).getByText('Your sign-in goes too.')).toBeInTheDocument()
    expect(within(dialog).getByText('You download a copy of your data at each centre separately.')).toBeInTheDocument()
  })

  it('shows the blockers the api names, with its amounts, and refuses', async () => {
    const { dialog, user } = await openDialog(
      erasurePreview({
        centres: [
          { ...jihErasureCentre, upcomingBookings: 2, debtMinor: 15000, blockers: ['upcoming_booking', 'debt'] },
        ],
      }),
    )

    expect(within(dialog).getByText(/You have upcoming bookings \(/)).toHaveTextContent('(2)')
    expect(within(dialog).getByText(/You have an unpaid fee of/)).toHaveTextContent('150')
    expect(within(dialog).getByRole('button', { name: 'Delete' })).toBeDisabled()

    await user.click(within(dialog).getByRole('link', { name: 'My bookings' }))
    expect(await screen.findByText('My bookings page')).toBeInTheDocument()
  })

  it('names what a pass still holds', async () => {
    const { dialog } = await openDialog(
      erasurePreview({ centres: [{ ...jihErasureCentre, passMinor: 180000, blockers: ['pass'] }] }),
    )

    expect(within(dialog).getByText(/Your pass still holds/)).toHaveTextContent('1,800')
    expect(within(dialog).getByRole('button', { name: 'Delete' })).toBeDisabled()
  })

  it('names the credit left and a payment still running', async () => {
    const { dialog } = await openDialog(
      erasurePreview({
        centres: [{ ...jihErasureCentre, creditMinor: 25000, blockers: ['credit', 'pending_payment'] }],
      }),
    )

    expect(within(dialog).getByText(/credit/i)).toHaveTextContent('250')
    expect(within(dialog).getByText(/still running|in progress/i)).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Delete' })).toBeDisabled()
  })

  it.each([
    [true, /You have credit of CZK\s1,240\. Use it up first, or have it paid out at reception\./u],
    [false, /You have credit of CZK\s1,240\. Use it up first, or talk to reception\./u],
  ])('the credit sentence follows the setting, payout %s', async (payoutAllowed, sentence) => {
    const { dialog } = await openDialog(
      erasurePreview({
        centres: [{ ...jihErasureCentre, creditMinor: 124000, payoutAllowed, blockers: ['credit'] }],
      }),
    )

    expect(within(dialog).getByText(/You have credit of/)).toHaveTextContent(sentence)
    expect(within(dialog).getByRole('button', { name: 'Delete' })).toBeDisabled()
  })

  it('does its own arithmetic on nothing: figures without a blocker show no blocker', async () => {
    const { dialog } = await openDialog(
      erasurePreview({ centres: [{ ...jihErasureCentre, upcomingBookings: 3, debtMinor: 5000, blockers: [] }] }),
    )

    expect(within(dialog).queryByText(/You have/)).not.toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Delete' })).toBeEnabled()
  })

  it('a blocker elsewhere does not stop deleting at this centre', async () => {
    const { dialog } = await openDialog(
      erasurePreview({
        centres: [jihErasureCentre, { ...severErasureCentre, upcomingBookings: 1, blockers: ['upcoming_booking'] }],
      }),
    )

    expect(within(dialog).queryByText(/You have/)).not.toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Delete' })).toBeEnabled()
  })

  it('a blocker elsewhere holds "everywhere" back: the centre by name, its currency, no link', async () => {
    const { dialog } = await openDialog(
      erasurePreview({
        centres: [
          jihErasureCentre,
          { ...severErasureCentre, upcomingBookings: 1, debtMinor: 600, blockers: ['upcoming_booking', 'debt'] },
        ],
      }),
      EVERYWHERE_ACTION,
      EVERYWHERE_TITLE,
    )

    expect(within(dialog).getByText('Fit Aréna Sever')).toBeInTheDocument()
    expect(within(dialog).getByText(/You have an unpaid fee of/)).toHaveTextContent('€6')
    expect(within(dialog).getByText('Until this is sorted out, we delete nothing.')).toBeInTheDocument()
    expect(within(dialog).queryByRole('link')).not.toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Delete' })).toBeDisabled()
  })

  it('offers signing in again for an old sign-in, and comes back to the same dialog', async () => {
    let deletes = 0
    server.use(deleteProfileHandler(erasureResult(), () => (deletes += 1)))
    const { dialog, user, auth } = await openDialog(erasurePreview({ reauthRequired: true }))

    expect(within(dialog).queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument()
    expect(within(dialog).getByText(/please sign in again first/)).toBeInTheDocument()

    await user.click(within(dialog).getByRole('button', { name: SIGN_IN_AGAIN }))

    expect(auth.signinRedirect).toHaveBeenCalledWith(
      expect.objectContaining({ prompt: 'login', state: { returnTo: `${PROFILE_ROUTE}?delete=centre` } }),
    )
    expect(deletes).toBe(0)
  })

  it('opens by itself on the way back from signing in', async () => {
    server.use(erasurePreviewHandler(() => erasurePreview()))
    renderSection(`${PROFILE_ROUTE}?delete=everywhere`)

    const dialog = await screen.findByRole('dialog', { name: EVERYWHERE_TITLE })
    expect(await within(dialog).findByRole('button', { name: 'Delete' })).toBeEnabled()
  })

  it('switches to signing in again when the api says the sign-in has aged meanwhile', async () => {
    server.use(deleteProfileHandler({ status: 403, code: 'REAUTH_REQUIRED' }))
    const { dialog, user, auth } = await openDialog(erasurePreview())

    await user.click(within(dialog).getByRole('button', { name: 'Delete' }))

    expect(await within(dialog).findByRole('button', { name: SIGN_IN_AGAIN })).toBeInTheDocument()
    expect(auth.signoutRedirect).not.toHaveBeenCalled()
  })

  it('a stale preview: the delete is refused, the dialog stays and shows the blocker, nobody is signed out', async () => {
    let preview = erasurePreview()
    server.use(
      erasurePreviewHandler(() => preview),
      deleteProfileHandler({
        status: 409,
        code: 'ERASURE_BLOCKED',
        details: ['Sportcentrum Jih', 'upcoming_booking'],
      }),
    )
    const user = userEvent.setup()
    const { auth } = renderWithProviders(<MyDataSection />, { route: PROFILE_ROUTE })
    await user.click(screen.getByRole('button', { name: CENTRE_ACTION }))
    const dialog = await screen.findByRole('dialog', { name: CENTRE_TITLE })
    const remove = await within(dialog).findByRole('button', { name: 'Delete' })
    preview = erasurePreview({
      centres: [{ ...jihErasureCentre, upcomingBookings: 1, blockers: ['upcoming_booking'] }],
    })

    await user.click(remove)

    expect(await within(dialog).findByText(/You have upcoming bookings \(/)).toHaveTextContent('(1)')
    expect(within(dialog).getByRole('button', { name: 'Delete' })).toBeDisabled()
    expect(auth.signoutRedirect).not.toHaveBeenCalled()
    expect(window.sessionStorage.getItem('bts-erasure-toast')).toBeNull()
  })

  it('says something changed when the refusal cannot be explained from a fresh preview', async () => {
    server.use(deleteProfileHandler({ status: 409, code: 'ERASURE_BLOCKED', details: ['Jih', 'debt'] }))
    const { dialog, user, auth } = await openDialog(erasurePreview())

    await user.click(within(dialog).getByRole('button', { name: 'Delete' }))

    expect(await within(dialog).findByRole('alert')).toHaveTextContent('something has changed')
    expect(auth.signoutRedirect).not.toHaveBeenCalled()
  })

  it('promises nothing changed only when the api said so', async () => {
    server.use(deleteAccountHandler({ status: 503, code: 'IDENTITY_UNAVAILABLE' }))
    const { dialog, user, auth } = await openDialog(erasurePreview(), EVERYWHERE_ACTION, EVERYWHERE_TITLE)

    await user.click(within(dialog).getByRole('button', { name: 'Delete' }))

    expect(await within(dialog).findByRole('alert')).toHaveTextContent('The deletion failed and nothing has changed.')
    expect(within(dialog).getByRole('button', { name: 'Delete' })).toBeEnabled()
    expect(auth.signoutRedirect).not.toHaveBeenCalled()
  })

  it('makes no such promise when no answer came', async () => {
    server.use(deleteProfileUnreachableHandler())
    const { dialog, user } = await openDialog(erasurePreview())

    await user.click(within(dialog).getByRole('button', { name: 'Delete' }))

    const alert = await within(dialog).findByRole('alert')
    expect(alert).toHaveTextContent('The deletion failed.')
    expect(alert).not.toHaveTextContent('nothing has changed')
  })

  it('offers another try when the preview cannot be read', async () => {
    server.use(erasurePreviewFailsHandler())
    const { user } = renderSection()
    await user.click(screen.getByRole('button', { name: CENTRE_ACTION }))
    const dialog = await screen.findByRole('dialog', { name: CENTRE_TITLE })

    expect(await within(dialog).findByText('We could not load the details.')).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Delete' })).toBeDisabled()

    server.use(erasurePreviewHandler(() => erasurePreview()))
    await user.click(within(dialog).getByRole('button', { name: 'Try again' }))

    expect(await within(dialog).findByText('Your sign-in goes too.')).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Delete' })).toBeEnabled()
  })

  it('reads the preview again each time it opens, and never shows the earlier one', async () => {
    let preview = erasurePreview()
    server.use(erasurePreviewHandler(() => preview))
    const { user } = renderSection()
    await user.click(screen.getByRole('button', { name: CENTRE_ACTION }))
    let dialog = await screen.findByRole('dialog', { name: CENTRE_TITLE })
    await within(dialog).findByText('Your sign-in goes too.')
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })

    preview = erasurePreview({ loginAfterThisCentre: 'kept_staff' })
    await user.click(screen.getByRole('button', { name: CENTRE_ACTION }))
    dialog = await screen.findByRole('dialog', { name: CENTRE_TITLE })

    expect(within(dialog).queryByText('Your sign-in goes too.')).not.toBeInTheDocument()
    expect(await within(dialog).findByText(/because you have a staff role/)).toBeInTheDocument()
  })

  it('is a bottom sheet with the action on top on the phone', async () => {
    vi.restoreAllMocks()
    mockViewport('phone')
    const { dialog } = await openDialog(erasurePreview())

    expect(dialog).toHaveClass('MuiPaper-root')
    expect(within(dialog).getByRole('button', { name: 'Delete' })).toBeEnabled()
    expect(within(dialog).getByRole('button', { name: 'Close' })).toBeInTheDocument()
  })

  it('keeps the address when the dialog closes, without the dialog', async () => {
    const { dialog, user } = await openDialog(erasurePreview())
    expect(screen.getByTestId('where')).toHaveTextContent(`${PROFILE_ROUTE}?delete=centre`)

    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))

    expect(screen.getByTestId('where').textContent).toBe(PROFILE_ROUTE)
  })
})

describe('after a deletion', () => {
  it.each([
    [erasureResult(), 'Your account and sign-in are deleted.'],
    [
      erasureResult({ loginRemoved: false, loginOutcome: 'kept_other_profiles' }),
      'Your account at this centre is deleted. Your sign-in stays.',
    ],
    [
      erasureResult({ loginRemoved: false, loginOutcome: 'kept_staff' }),
      'Your account is deleted. Your sign-in stays because of your staff role at a centre.',
    ],
    [
      erasureResult({ loginRemoved: false, loginOutcome: 'kept_platform_admin' }),
      'Your account is deleted. Your sign-in stays because of your access to the platform administration.',
    ],
  ])('signs out through the identity service, then the home tells what happened', async (result, toast) => {
    server.use(deleteProfileHandler(result))
    const { dialog, user, auth, unmount } = await openDialog(erasurePreview())

    await user.click(within(dialog).getByRole('button', { name: 'Delete' }))

    await waitFor(() => {
      expect(auth.signoutRedirect).toHaveBeenCalledWith({
        post_logout_redirect_uri: `${window.location.origin}${HOME_ROUTE}`,
      })
    })
    // Keycloak brings the browser back to the centre's home: the toast waits there, once.
    unmount()
    renderWithProviders(<ErasureDoneToast />)
    expect(await screen.findByText(toast)).toBeInTheDocument()
    expect(window.sessionStorage.getItem('bts-erasure-toast')).toBeNull()
  })

  it('stays away from the identity service while the login is still going: home, signed out, with the line', async () => {
    server.use(deleteAccountHandler(erasureResult({ pending: true, loginRemoved: false })))
    const { dialog, user, auth } = await openDialog(erasurePreview(), EVERYWHERE_ACTION, EVERYWHERE_TITLE)

    await user.click(within(dialog).getByRole('button', { name: 'Delete' }))

    expect(
      await screen.findByText(/We are finishing the removal of your sign-in in the background/, undefined, {
        timeout: 3000,
      }),
    ).toBeInTheDocument()
    expect(screen.getByTestId('where').textContent).toBe(HOME_ROUTE)
    expect(auth.removeUser).toHaveBeenCalledOnce()
    expect(auth.signoutRedirect).not.toHaveBeenCalled()
  })

  it('a retry whose first press already deleted the profile counts as done', async () => {
    server.use(deleteProfileHandler({ status: 404, code: 'PROFILE_NOT_FOUND' }))
    const { dialog, user, auth } = await openDialog(erasurePreview({ loginAfterThisCentre: 'kept_other_profiles' }))

    await user.click(within(dialog).getByRole('button', { name: 'Delete' }))

    await waitFor(() => {
      expect(auth.signoutRedirect).toHaveBeenCalledOnce()
    })
  })

  it('shows no toast on an ordinary visit to the home', () => {
    renderWithProviders(<ErasureDoneToast />)

    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })
})
