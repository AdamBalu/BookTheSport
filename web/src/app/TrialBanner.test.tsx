import { getI18n } from 'react-i18next'
import { Route, Routes } from 'react-router'
import { act, screen, within } from '@testing-library/react'

import { jihCentre, trialCentre } from 'src/test/fixtures/centre-context'
import { meHandler, staffMe } from 'src/test/mocks/me.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'
import { mockViewport } from 'src/test/viewport'

import { StaffLayout } from './StaffLayout'

import type { CentreContextDto } from 'src/api/model'

const HOURS_A_DAY = 24

const renderShell = (centre: CentreContextDto) => {
  server.use(meHandler(() => staffMe('centre_admin', false)))
  renderWithProviders(
    <Routes>
      <Route element={<StaffLayout />}>
        <Route index element={<p>The staff page</p>} />
      </Route>
    </Routes>,
    { centre },
  )
}

describe('TrialBanner', () => {
  beforeEach(() => {
    mockViewport('desktop')
  })

  it('offers the customer side of the trial in one step', async () => {
    renderShell(trialCentre())

    const line = await screen.findByRole('status')
    expect(within(line).getByRole('link', { name: 'View as a customer' })).toHaveAttribute('href', '/')
  })

  it('tells the staff of a fresh trial how many days are left, above the page', async () => {
    renderShell(trialCentre())

    const line = await screen.findByRole('status')
    expect(line).toHaveTextContent('Trial centre · 14 days left')
    expect(line.compareDocumentPosition(screen.getByText('The staff page'))).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  })

  it('counts a part of a day as a day, in the singular', async () => {
    renderShell(trialCentre(2))

    expect(await screen.findByRole('status')).toHaveTextContent('Trial centre · 1 day left')
  })

  it('reads in Czech with its plural forms', async () => {
    await act(() => getI18n().changeLanguage('cs'))
    renderShell(trialCentre(3 * HOURS_A_DAY - 1))

    expect(await screen.findByText('Zkušební centrum · zbývají 3 dny')).toBeInTheDocument()
    await act(() => getI18n().changeLanguage('en'))
  })

  it('is not there in a real centre', async () => {
    renderShell(jihCentre)

    expect(await screen.findByText('The staff page')).toBeInTheDocument()
    expect(screen.queryByText(/Trial centre/)).not.toBeInTheDocument()
  })
})
