import { screen, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { openRowMenu } from 'src/test/menu'
import { centresListHandler, centresSummaryHandler } from 'src/test/mocks/platform.mock'
import { createRequestHandler, myRequests, myRequestsHandler } from 'src/test/mocks/supportAccess.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'

import { CentresView } from './CentresView'

const SEVER_ID = 'a1b2c3d4-0000-4000-8000-000000000003'
const REQUEST_ITEM = 'Request access to customers'

const renderCentres = () => {
  server.use(
    centresListHandler(),
    centresSummaryHandler(),
    myRequestsHandler(() => myRequests),
  )
  const user = userEvent.setup()
  renderWithProviders(<CentresView />)
  return user
}

const openRequestDialog = async (user: ReturnType<typeof userEvent.setup>) => {
  await screen.findByText('Fit Aréna Sever')
  await user.click(within(await openRowMenu(user, 'Fit Aréna Sever')).getByRole('menuitem', { name: REQUEST_ITEM }))
  return screen.getByRole('dialog', { name: REQUEST_ITEM })
}

describe('SupportRequestDialog', () => {
  it('offers the request only on an active centre without an open request or grant of the caller (G-S2)', async () => {
    const user = renderCentres()
    await screen.findByText('Fit Aréna Sever')

    for (const name of ['Sportcentrum Jih', 'Hala Na Kopci', 'Tenisový klub Lipová']) {
      const menu = await openRowMenu(user, name)
      expect(within(menu).queryByRole('menuitem', { name: REQUEST_ITEM })).not.toBeInTheDocument()
      await user.keyboard('{Escape}')
    }
    const sever = await openRowMenu(user, 'Fit Aréna Sever')
    expect(within(sever).getByRole('menuitem', { name: REQUEST_ITEM })).toBeInTheDocument()
  })

  it('asks for a reason of at least ten characters', async () => {
    const calls: string[] = []
    server.use(createRequestHandler((id) => calls.push(id)))
    const user = renderCentres()
    const dialog = await openRequestDialog(user)

    expect(within(dialog).getByText('Fit Aréna Sever')).toBeInTheDocument()
    await user.type(within(dialog).getByLabelText('Reason'), 'Krátké')
    await user.click(within(dialog).getByRole('button', { name: 'Send request' }))

    expect(await within(dialog).findByText('Describe the reason in at least ten characters.')).toBeInTheDocument()
    expect(calls).toHaveLength(0)
  })

  it('sends the request with its reason and says it waits for the centre admin', async () => {
    const sent: { centreId: string; reason: string }[] = []
    server.use(createRequestHandler((centreId, body) => sent.push({ centreId, reason: body.reason })))
    const user = renderCentres()
    const dialog = await openRequestDialog(user)

    await user.type(within(dialog).getByLabelText('Reason'), '  Zákazník hlásí chybu v kartě  ')
    await user.click(within(dialog).getByRole('button', { name: 'Send request' }))

    expect(
      await screen.findByText('The request waits for the admin of Fit Aréna Sever to approve it.'),
    ).toBeInTheDocument()
    expect(sent).toEqual([{ centreId: SEVER_ID, reason: 'Zákazník hlásí chybu v kartě' }])
  })

  it('surfaces an open request the api refuses as the error toast', async () => {
    server.use(createRequestHandler(() => undefined, { status: 409, code: 'SUPPORT_REQUEST_OPEN' }))
    const user = renderCentres()
    const dialog = await openRequestDialog(user)

    await user.type(within(dialog).getByLabelText('Reason'), 'Zákazník hlásí chybu v kartě')
    await user.click(within(dialog).getByRole('button', { name: 'Send request' }))

    expect(
      await screen.findByText('You already have an open request or an active access at this centre.'),
    ).toBeInTheDocument()
  })
})
