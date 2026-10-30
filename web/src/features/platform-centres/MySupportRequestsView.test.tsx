import { getI18n } from 'react-i18next'
import { act, screen, within } from '@testing-library/react'

import { freezeDate } from 'src/test/clock'
import { myRequests, myRequestsHandler, SUPPORT_NOW } from 'src/test/mocks/supportAccess.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'

import { MySupportRequestsView } from './MySupportRequestsView'

const row = async (centre: string) => (await screen.findByText(centre)).closest('tr') as HTMLElement

describe('MySupportRequestsView', () => {
  freezeDate(SUPPORT_NOW)

  // The console writes times on the operator's own clock: the suite runs in America/Los_Angeles (vite.config.ts).
  it('lists the requests with their states; only the active grant opens the centre (G-S2, cs)', async () => {
    await act(() => getI18n().changeLanguage('cs'))
    server.use(myRequestsHandler(() => myRequests))
    renderWithProviders(<MySupportRequestsView />)

    const jih = await row('Sportcentrum Jih')
    expect(within(jih).getByText('jih.bookthesport.test')).toBeInTheDocument()
    expect(within(jih).getByText('Schváleno')).toBeInTheDocument()
    expect(within(jih).getByText('platí do 1. 11. 5:00')).toBeInTheDocument()
    expect(within(jih).getByRole('link', { name: 'Otevřít centrum' })).toHaveAttribute(
      'href',
      'http://jih.bookthesport.test/customers',
    )

    const kopec = await row('Hala Na Kopci')
    expect(within(kopec).getByText('Čeká na schválení')).toBeInTheDocument()
    expect(within(kopec).getByText('propadne zítra v 1:40')).toBeInTheDocument()
    expect(within(kopec).getByText('Dnes 1:40')).toBeInTheDocument()
    expect(within(kopec).queryByRole('link')).not.toBeInTheDocument()

    const sever = await row('Fit Aréna Sever')
    expect(within(sever).getByText('Zamítnuto')).toBeInTheDocument()
    expect(within(sever).queryByRole('link')).not.toBeInTheDocument()
  })

  it('says when there is no request yet', async () => {
    server.use(myRequestsHandler(() => []))
    renderWithProviders(<MySupportRequestsView />)

    expect(await screen.findByRole('heading', { name: 'No requests yet' })).toBeInTheDocument()
  })
})
