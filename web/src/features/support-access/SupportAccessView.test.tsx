import { getI18n } from 'react-i18next'
import { act, screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { freezeDate } from 'src/test/clock'
import {
  activeGrant,
  allGrants,
  approveHandler,
  grantActionHandler,
  pendingGrant,
  SUPPORT_NOW,
  supportGrantsHandler,
} from 'src/test/mocks/supportAccess.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'

import { SupportAccessView } from './SupportAccessView'

import type { SupportGrantDto } from 'src/api/model'

const renderView = (grants: () => SupportGrantDto[] = () => allGrants) => {
  server.use(supportGrantsHandler(grants))
  const user = userEvent.setup()
  renderWithProviders(<SupportAccessView />)
  return user
}

const element = (node: Element | null | undefined) => {
  if (!(node instanceof HTMLElement)) throw new Error('element not found')
  return node
}

const card = async (name: string, suffix = 'BookTheSport support') =>
  element((await screen.findByRole('heading', { name: `${name} · ${suffix}` })).closest('.MuiCard-root'))

describe('SupportAccessView', () => {
  freezeDate(SUPPORT_NOW)

  it('shows the pending request, the active grant and the history as G-S1 draws them (cs)', async () => {
    await act(() => getI18n().changeLanguage('cs'))
    renderView()

    const pending = await card('Jana Svobodová', 'podpora BookTheSport')
    expect(within(pending).getByText('jana.svobodova@bookthesport.test · žádost dnes 9:40')).toBeInTheDocument()
    expect(within(pending).getByText('Čeká na schválení')).toBeInTheDocument()
    expect(within(pending).getByText(`„${pendingGrant.reason}“`)).toBeInTheDocument()
    expect(within(pending).getByRole('radio', { name: '24 h' })).toHaveAttribute('aria-checked', 'true')
    expect(within(pending).getByText('Bez odpovědi žádost po 24 hodinách propadne.')).toBeInTheDocument()

    const active = await card('Lukáš Horák', 'podpora BookTheSport')
    expect(within(active).getByText('lukas.horak@bookthesport.test · schváleno · Martin S.')).toBeInTheDocument()
    expect(within(active).getByText('Platí do 1. 11. 14:00')).toBeInTheDocument()
    expect(within(active).getByRole('button', { name: 'Zrušit přístup' })).toBeInTheDocument()

    const history = screen.getByRole('table', { name: 'Historie' })
    const rows = within(history).getAllByRole('row')
    expect(rows).toHaveLength(4)
    expect(within(element(rows[1])).getByText('Vypršelo')).toBeInTheDocument()
    expect(within(element(rows[1])).getByText('platilo do 12. 10. 16:25')).toBeInTheDocument()
    expect(within(element(rows[2])).getByText('Zamítnuto')).toBeInTheDocument()
    expect(within(element(rows[3])).getByText('Bez odpovědi')).toBeInTheDocument()
    expect(within(element(rows[3])).getByText('propadlo 3. 9. 8:40')).toBeInTheDocument()
  })

  it('shows the empty state when support never asked', async () => {
    renderView(() => [])

    expect(await screen.findByText('Support has not asked for access yet.')).toBeInTheDocument()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
  })

  it('approves for the chosen hours only after the confirm dialog, then shows the grant as active', async () => {
    let grants = allGrants
    const approved: { id: string; hours: number }[] = []
    server.use(
      approveHandler((id, body) => {
        approved.push({ id, hours: body.hours })
        grants = [{ ...pendingGrant, state: 'active', validUntil: '2026-11-01T10:00:00Z' }, activeGrant]
      }),
    )
    const user = renderView(() => grants)
    const pending = await card('Jana Svobodová')

    await user.click(within(pending).getByRole('radio', { name: '48 h' }))
    await user.click(within(pending).getByRole('button', { name: 'Approve' }))
    const dialog = screen.getByRole('dialog', { name: 'Approve support access' })
    expect(within(dialog).getByText(/will see the customer search, list and cards for 48 h/)).toBeInTheDocument()
    expect(approved).toHaveLength(0)

    await user.click(within(dialog).getByRole('button', { name: 'Approve for 48 h' }))

    expect(await screen.findByText('Access for Jana Svobodová is approved.')).toBeInTheDocument()
    expect(approved).toEqual([{ id: pendingGrant.id, hours: 48 }])
    await waitFor(() => {
      expect(screen.queryByText('Waiting for you')).not.toBeInTheDocument()
    })
  })

  it('declines a pending request', async () => {
    const declined: string[] = []
    server.use(grantActionHandler('decline', (id) => declined.push(id)))
    const user = renderView()

    await user.click(within(await card('Jana Svobodová')).getByRole('button', { name: 'Decline' }))

    expect(await screen.findByText('The request is declined.')).toBeInTheDocument()
    expect(declined).toEqual([pendingGrant.id])
  })

  it('revokes the active grant in place and says so', async () => {
    const revoked: string[] = []
    server.use(grantActionHandler('revoke', (id) => revoked.push(id)))
    const user = renderView()

    await user.click(within(await card('Lukáš Horák')).getByRole('button', { name: 'Revoke access' }))

    expect(await screen.findByText('Support access is revoked.')).toBeInTheDocument()
    expect(revoked).toEqual([activeGrant.id])
  })

  it('surfaces a refused revoke as the error toast', async () => {
    server.use(grantActionHandler('revoke', () => undefined, { status: 409, code: 'SUPPORT_GRANT_NOT_ACTIVE' }))
    const user = renderView()

    await user.click(within(await card('Lukáš Horák')).getByRole('button', { name: 'Revoke access' }))

    expect(await screen.findByText('This access has already ended.')).toBeInTheDocument()
  })
})
