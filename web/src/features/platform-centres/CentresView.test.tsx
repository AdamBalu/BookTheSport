import { getI18n } from 'react-i18next'
import { act, screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { openRowMenu } from 'src/test/menu'
import {
  centreModulesHandlers,
  centresListEmptyHandler,
  centresListFailsHandler,
  centresListHandler,
  centresListSlowHandler,
  centresSummaryFailsHandler,
  centresSummaryHandler,
  centreStatusHandler,
  exportCentreFailsHandler,
  exportCentreHandler,
  inviteAdminFailsHandler,
  inviteAdminHandler,
  jihRow,
  lipovaRow,
  preliveRow,
  snapshotsListHandler,
} from 'src/test/mocks/platform.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'

import { CentresView } from './CentresView'

const renderCentres = (onQuery?: (params: URLSearchParams) => void) => {
  server.use(centresListHandler(onQuery), centresSummaryHandler())
  const user = userEvent.setup()
  renderWithProviders(<CentresView />)
  return user
}

// The loaded table carries the page title as its name; the skeleton's has none.
const table = () => screen.findByRole('table', { name: /^(Centres|Centra)$/ })
const row = async (name: string) => (await within(await table()).findByText(name)).closest('tr') as HTMLElement

describe('CentresView', () => {
  it('lists the centres with their configuration, domain and status, and the counts', async () => {
    renderCentres()

    const kopec = await row('Hala Na Kopci')
    expect(within(kopec).getByText('rezervace.halanakopci.cz')).toBeInTheDocument()
    expect(within(kopec).getByText('Custom domain')).toBeInTheDocument()
    expect(within(kopec).getByText('Active')).toBeInTheDocument()
    expect(within(kopec).getByRole('button', { name: 'Suspend' })).toBeInTheDocument()

    const sever = await row('Fit Aréna Sever')
    expect(within(sever).getByText('EUR · English · Europe/Bratislava')).toBeInTheDocument()
    expect(within(sever).queryByText('Custom domain')).not.toBeInTheDocument()

    const lipova = await row('Tenisový klub Lipová')
    expect(within(lipova).getByText('Suspended')).toBeInTheDocument()
    expect(within(lipova).getByRole('button', { name: 'Resume' })).toBeInTheDocument()

    expect(screen.getByText("4 centres · 1 suspended · no access to customers' personal data")).toBeInTheDocument()
  })

  it('shows the suspended badge and the day of the suspension in Czech', async () => {
    await act(() => getI18n().changeLanguage('cs'))
    renderCentres()

    const lipova = await row('Tenisový klub Lipová')
    expect(within(lipova).getByText('Pozastaveno')).toBeInTheDocument()
    expect(within(lipova).getByText('od 1. 10. 2026')).toBeInTheDocument()
    expect(within(await row('Sportcentrum Jih')).getByText('CZK · čeština · Europe/Prague')).toBeInTheDocument()
    expect(screen.getByText('4 centra · 1 pozastavené · bez přístupu k osobním údajům zákazníků')).toBeInTheDocument()
  })

  describe('modules (G-CM1)', () => {
    it('offers Modules above Export on every status', async () => {
      server.use(centresListHandler(undefined, [jihRow, lipovaRow, preliveRow]), centresSummaryHandler())
      const user = userEvent.setup()
      renderWithProviders(<CentresView />)

      for (const name of ['Sportcentrum Jih', 'Tenisový klub Lipová', 'Squash Club Ostrov']) {
        const menu = await openRowMenu(user, name)
        const items = within(menu).getAllByRole('menuitem')
        expect(items[0]).toHaveTextContent('Modules')
        expect(items[0]).toBeEnabled()
        expect(items[1]).toHaveTextContent('Export')
        await user.keyboard('{Escape}')
        await waitFor(() => {
          expect(screen.queryByRole('menu')).not.toBeInTheDocument()
        })
      }
    })

    it('opens the switches of the row it was picked on', async () => {
      server.use(...centreModulesHandlers())
      const user = renderCentres()

      await user.click(within(await openRowMenu(user, 'Sportcentrum Jih')).getByRole('menuitem', { name: 'Modules' }))

      const dialog = await screen.findByRole('dialog', { name: 'Centre modules' })
      expect(within(dialog).getByText('Sportcentrum Jih')).toBeInTheDocument()
      expect(await within(dialog).findAllByRole('switch')).toHaveLength(8)
    })

    it('reads the centres again once a switch has saved', async () => {
      const lists = vi.fn()
      server.use(...centreModulesHandlers())
      const user = renderCentres(lists)

      await user.click(within(await openRowMenu(user, 'Sportcentrum Jih')).getByRole('menuitem', { name: 'Modules' }))
      const dialog = await screen.findByRole('dialog', { name: 'Centre modules' })
      const reads = lists.mock.calls.length
      await user.click(await within(dialog).findByRole('switch', { name: 'Credit' }))

      await waitFor(() => {
        expect(lists.mock.calls.length).toBeGreaterThan(reads)
      })
    })

    it('says in one caption what a row has off, and nothing when all is on', async () => {
      server.use(
        centresListHandler(undefined, [{ ...preliveRow, modulesOff: ['reservations', 'credit'] }, jihRow]),
        centresSummaryHandler(),
      )
      renderWithProviders(<CentresView />)

      const off = await row('Squash Club Ostrov')
      expect(within(off).getByText('Off: Reservations, Credit')).toBeInTheDocument()
      expect(within(await row('Sportcentrum Jih')).queryByText(/^Off:/)).not.toBeInTheDocument()
    })
  })

  describe('a centre before opening (G-M3)', () => {
    const renderWithPrelive = () => {
      server.use(centresListHandler(undefined, [jihRow, preliveRow]), centresSummaryHandler())
      const user = userEvent.setup()
      renderWithProviders(<CentresView />)
      return user
    }

    it('shows its own status, in both languages, and can only be suspended', async () => {
      renderWithPrelive()

      const ostrov = await row('Squash Club Ostrov')
      expect(within(ostrov).getByText('Before opening')).toBeInTheDocument()
      expect(within(ostrov).getByRole('button', { name: 'Suspend' })).toBeInTheDocument()
      expect(within(ostrov).queryByRole('button', { name: 'Resume' })).not.toBeInTheDocument()

      await act(() => getI18n().changeLanguage('cs'))
      expect(within(ostrov).getByText('Před spuštěním')).toBeInTheDocument()
      await act(() => getI18n().changeLanguage('en'))
    })

    it('keeps the support request, because the import needs a live grant; restore stays disabled', async () => {
      const user = renderWithPrelive()

      const menu = await openRowMenu(user, 'Squash Club Ostrov')
      expect(within(menu).getByRole('menuitem', { name: 'Request access to customers' })).toBeInTheDocument()
      expect(within(menu).getByRole('menuitem', { name: /Restore from backup/ })).toHaveAttribute(
        'aria-disabled',
        'true',
      )
    })

    it('can be filtered for', async () => {
      const queries: URLSearchParams[] = []
      server.use(
        centresListHandler((params) => queries.push(params), [jihRow, preliveRow]),
        centresSummaryHandler(),
      )
      const user = userEvent.setup()
      renderWithProviders(<CentresView />)
      await row('Sportcentrum Jih')

      await user.click(screen.getByRole('button', { name: 'Before opening' }))

      await waitFor(() => {
        expect(queries.at(-1)?.get('status')).toBe('prelive')
      })
    })
  })

  it('filters by status with the chips and searches by name or domain', async () => {
    const queries: URLSearchParams[] = []
    const user = renderCentres((params) => queries.push(params))
    await row('Sportcentrum Jih')

    await user.click(screen.getByRole('button', { name: 'Suspended' }))

    await waitFor(() => {
      expect(within(screen.getByRole('table')).queryByText('Sportcentrum Jih')).not.toBeInTheDocument()
    })
    expect(screen.getByRole('button', { name: 'Suspended' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'false')
    expect(within(screen.getByRole('table')).getByText('Tenisový klub Lipová')).toBeInTheDocument()
    expect(queries.at(-1)?.get('status')).toBe('suspended')

    await user.click(screen.getByRole('button', { name: 'All' }))
    await user.type(screen.getByRole('searchbox', { name: 'Search centres' }), 'halanakopci')

    await waitFor(() => {
      expect(within(screen.getByRole('table')).queryByText('Sportcentrum Jih')).not.toBeInTheDocument()
    })
    expect(within(screen.getByRole('table')).getByText('Hala Na Kopci')).toBeInTheDocument()
    expect(queries.at(-1)?.get('search')).toBe('halanakopci')
    expect(queries.at(-1)?.has('status')).toBe(false)
  })

  it('says so when nothing matches, and offers a reload when the list fails', async () => {
    const user = renderCentres()
    await row('Sportcentrum Jih')

    await user.type(screen.getByRole('searchbox', { name: 'Search centres' }), 'nothing-like-this')

    expect(await screen.findByRole('heading', { name: 'Nothing found' })).toBeInTheDocument()

    server.use(centresListFailsHandler())
    await user.type(screen.getByRole('searchbox', { name: 'Search centres' }), 'x')

    expect(await screen.findByRole('heading', { name: 'The centres could not be loaded.' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Reload' })).toBeInTheDocument()
  })

  it('points to "New centre" while there is no centre at all', async () => {
    server.use(centresListEmptyHandler(), centresSummaryHandler({ active: 0, suspended: 0, prelive: 0 }))
    renderWithProviders(<CentresView />)

    expect(await screen.findByRole('heading', { name: 'No centres yet' })).toBeInTheDocument()
    expect(screen.getByText('Create the first one with "New centre".')).toBeInTheDocument()
    expect(await screen.findByText("0 centres · no access to customers' personal data")).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Nothing found' })).not.toBeInTheDocument()
  })

  it('keeps "No centres yet" away while a filter change still shows the previous, empty result', async () => {
    server.use(centresListSlowHandler(300), centresSummaryHandler())
    const user = userEvent.setup()
    renderWithProviders(<CentresView />)
    await row('Sportcentrum Jih')

    await user.click(screen.getByRole('button', { name: 'Suspended' }))
    expect(await screen.findByRole('heading', { name: 'Nothing found' })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'All' }))
    expect(screen.getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.queryByRole('heading', { name: 'No centres yet' })).not.toBeInTheDocument()
    expect(await row('Sportcentrum Jih')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'No centres yet' })).not.toBeInTheDocument()
  })

  it.each([
    [{ active: 3, suspended: 2, prelive: 0 }, '5 center · 2 pozastavená · bez přístupu k osobním údajům zákazníků'],
    [{ active: 0, suspended: 5, prelive: 0 }, '5 center · 5 pozastavených · bez přístupu k osobním údajům zákazníků'],
    [{ active: 2, suspended: 0, prelive: 0 }, '2 centra · bez přístupu k osobním údajům zákazníků'],
  ])('counts %j in the subtitle with Czech plurals', async (summary, text) => {
    await act(() => getI18n().changeLanguage('cs'))
    server.use(centresListHandler(), centresSummaryHandler(summary))
    renderWithProviders(<CentresView />)

    expect(await screen.findByText(text)).toBeInTheDocument()
  })

  it('leaves the counts out of the subtitle when the summary fails', async () => {
    server.use(centresListHandler(), centresSummaryFailsHandler())
    renderWithProviders(<CentresView />)

    await row('Sportcentrum Jih')
    expect(screen.queryByText(/no access to customers' personal data/)).not.toBeInTheDocument()
  })

  it('suspends an active centre and resumes a suspended one', async () => {
    const calls: string[] = []
    server.use(
      centreStatusHandler('suspend', (id) => calls.push(`suspend ${id}`)),
      centreStatusHandler('reactivate', (id) => calls.push(`reactivate ${id}`)),
    )
    const user = renderCentres()

    await user.click(within(await row('Sportcentrum Jih')).getByRole('button', { name: 'Suspend' }))
    expect(await screen.findByText('Sportcentrum Jih is suspended.')).toBeInTheDocument()

    await user.click(within(await row('Tenisový klub Lipová')).getByRole('button', { name: 'Resume' }))
    expect(await screen.findByText('Tenisový klub Lipová is running again.')).toBeInTheDocument()

    expect(calls).toEqual([`suspend ${jihRow.id}`, `reactivate ${lipovaRow.id}`])
  })

  it('offers "Invite an administrator" only while a centre has no active administrator', async () => {
    const user = renderCentres()

    const active = await openRowMenu(user, 'Sportcentrum Jih')
    expect(within(active).queryByRole('menuitem', { name: 'Invite an administrator' })).not.toBeInTheDocument()
    expect(within(active).getByRole('menuitem', { name: 'Export data' })).not.toHaveAttribute('aria-disabled')
    expect(within(active).getByRole('menuitem', { name: /Restore from backup/ })).toHaveAttribute(
      'aria-disabled',
      'true',
    )
    expect(within(active).getByText('Suspend the centre first')).toBeInTheDocument()
    await user.keyboard('{Escape}')

    const invited = await openRowMenu(user, 'Hala Na Kopci')
    expect(within(invited).getByRole('menuitem', { name: 'Invite an administrator' })).toBeInTheDocument()
    await user.keyboard('{Escape}')

    const none = await openRowMenu(user, 'Tenisový klub Lipová')
    expect(within(none).getByRole('menuitem', { name: 'Invite an administrator' })).toBeInTheDocument()
    expect(within(none).queryByText('Suspend the centre first')).not.toBeInTheDocument()
  })

  it('invites an administrator from the row menu', async () => {
    let invitation: unknown
    server.use(
      inviteAdminHandler((id, body) => {
        invitation = { id, body }
      }),
    )
    const user = renderCentres()

    await user.click(within(await openRowMenu(user, 'Tenisový klub Lipová')).getByRole('menuitem', { name: /Invite/ }))
    const dialog = screen.getByRole('dialog', { name: 'Invite an administrator' })
    expect(within(dialog).getByText('Centre Tenisový klub Lipová')).toBeInTheDocument()

    await user.click(within(dialog).getByRole('button', { name: 'Send invitation' }))
    expect(await within(dialog).findByText('This field is required.')).toBeInTheDocument()

    await user.type(within(dialog).getByRole('textbox', { name: "Administrator's e-mail" }), 'spravce@lipova.cz')
    await user.click(within(dialog).getByRole('button', { name: 'Send invitation' }))

    expect(await screen.findByText('We sent the invitation to spravce@lipova.cz.')).toBeInTheDocument()
    expect(invitation).toEqual({ id: lipovaRow.id, body: { email: 'spravce@lipova.cz' } })
  })

  it('says why an invitation was refused', async () => {
    server.use(inviteAdminFailsHandler(409, 'CENTRE_HAS_ADMIN'))
    const user = renderCentres()

    await user.click(within(await openRowMenu(user, 'Hala Na Kopci')).getByRole('menuitem', { name: /Invite/ }))
    const dialog = screen.getByRole('dialog', { name: 'Invite an administrator' })
    await user.type(within(dialog).getByRole('textbox', { name: "Administrator's e-mail" }), 'spravce@kopec.cz')
    await user.click(within(dialog).getByRole('button', { name: 'Send invitation' }))

    expect(await screen.findByText('The centre already has an active administrator.')).toBeInTheDocument()
  })

  it('starts an export from the row menu, and says when another data job runs', async () => {
    const exports: string[] = []
    server.use(exportCentreHandler((id) => exports.push(id)))
    const user = renderCentres()

    await user.click(within(await openRowMenu(user, 'Sportcentrum Jih')).getByRole('menuitem', { name: 'Export data' }))

    expect(await screen.findByText('Export started')).toBeInTheDocument()
    expect(exports).toEqual([jihRow.id])

    server.use(exportCentreFailsHandler(409, 'DATA_JOB_RUNNING'))
    await user.click(within(await openRowMenu(user, 'Sportcentrum Jih')).getByRole('menuitem', { name: 'Export data' }))

    expect(
      await screen.findByText('An export or restore is already running for this centre. Wait until it finishes.'),
    ).toBeInTheDocument()
  })

  it('opens the restore dialog of a suspended centre', async () => {
    server.use(snapshotsListHandler())
    const user = renderCentres()

    await user.click(
      within(await openRowMenu(user, 'Tenisový klub Lipová')).getByRole('menuitem', { name: 'Restore from backup' }),
    )
    const dialog = screen.getByRole('dialog', { name: 'Restore from backup · Tenisový klub Lipová' })
    expect(await within(dialog).findByRole('radiogroup', { name: 'Backups' })).toBeInTheDocument()

    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })
  })
})
