import { Route, Routes } from 'react-router'
import { http } from 'msw'
import { screen, within } from '@testing-library/react'

import { customerListGetAll } from 'src/api/endpoints/customer-desk/customer-desk'
import { freezeDate } from 'src/test/clock'
import { meHandler, staffMe, supportMe } from 'src/test/mocks/me.mock'
import { failure } from 'src/test/mocks/respond'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'
import { mockViewport } from 'src/test/viewport'

import { DeskShell } from './DeskShell'
import { CUSTOMERS_ROUTE } from './routes'

import type { MeDto } from 'src/api/model'

const CUSTOMERS_URL = 'http://localhost/api/customers/list'

const ListProbe = () => <p>Customers page</p>

const renderDesk = (me: () => MeDto) => {
  server.use(meHandler(me))
  return renderWithProviders(
    <Routes>
      <Route element={<DeskShell />}>
        <Route path={CUSTOMERS_ROUTE} element={<ListProbe />} />
      </Route>
    </Routes>,
    { route: CUSTOMERS_ROUTE },
  )
}

describe('DeskShell', () => {
  freezeDate('2026-10-30T10:00:00.000Z')

  it('gives platform support the read-only layout: the banner, Customers only, who it is (G-S3)', async () => {
    renderDesk(() => supportMe)

    expect(await screen.findByRole('status')).toHaveTextContent('Support access · read-only · until 01/11 14:00')
    const nav = screen.getByRole('navigation', { name: 'Front desk' })
    expect(
      within(nav)
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual(['Customers'])
    expect(screen.queryByRole('navigation', { name: 'Main navigation' })).not.toBeInTheDocument()
    expect(screen.getByText('Lukáš H.')).toBeInTheDocument()
    expect(screen.getByText('Book a Sport support')).toBeInTheDocument()
    expect(screen.getByText('Customers page')).toBeInTheDocument()
  })

  it('says the access ended once a read answers 404 and GET /me no longer carries the grant', async () => {
    let ended = false
    server.use(
      http.post(CUSTOMERS_URL, () => {
        ended = true
        return failure(404, 'NOT_FOUND')
      }),
    )
    const { queryClient } = renderDesk(() => (ended ? { ...supportMe, support: null } : supportMe))
    await screen.findByText('Customers page')

    // A desk read after the grant ended: the api answers the unknown-route 404.
    await queryClient
      .query({
        queryKey: ['POST', '/customers/list'],
        queryFn: () => customerListGetAll({}),
      })
      .catch(() => undefined)

    expect(await screen.findByRole('heading', { name: 'Support access has ended' })).toBeInTheDocument()
    expect(screen.getByText(/It was valid until 01\/11 14:00/)).toBeInTheDocument()
    expect(screen.queryByText('Customers page')).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Customers' })).not.toBeInTheDocument()
  })

  it('keeps staff in the staff layout without the support banner', async () => {
    mockViewport('desktop')
    renderDesk(() => staffMe('reception'))

    expect(await screen.findByText('Customers page')).toBeInTheDocument()
    expect(screen.getByText(/^Reception/)).toBeInTheDocument()
    expect(screen.queryByText(/read-only/)).not.toBeInTheDocument()
  })
})
