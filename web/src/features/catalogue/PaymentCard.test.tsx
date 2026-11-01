import { screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { catalogueStore, sauna, SQUASH } from 'src/test/mocks/catalogue.mock'
import { companyStore, disconnectedGateway, testGateway } from 'src/test/mocks/company.mock'
import { meHandler, staffMe } from 'src/test/mocks/me.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'
import { mockViewport } from 'src/test/viewport'

import { ResourcesView } from './ResourcesView'

const ACTIVITY_URL = `/api/catalogue/activities/${SQUASH}`

const renderPayment = async (gateway = testGateway) => {
  const store = catalogueStore()
  server.use(
    meHandler(() => staffMe('centre_admin')),
    ...companyStore({ gateway }).handlers,
    ...store.handlers,
  )
  const user = userEvent.setup()
  renderWithProviders(<ResourcesView />)
  const card = within(await screen.findByRole('region', { name: 'Payment' }))
  return { user, store, card, toggle: card.getByRole('switch', { name: 'Online payment' }) }
}

describe('Rezervuje se (G-V12)', () => {
  beforeEach(() => {
    mockViewport('desktop')
    Element.prototype.scrollIntoView = vi.fn()
  })

  it('keeps a sport with courts bookable, with the reason on the X', async () => {
    const store = catalogueStore()
    server.use(
      meHandler(() => staffMe('centre_admin')),
      ...companyStore({ gateway: testGateway }).handlers,
      ...store.handlers,
    )
    const user = userEvent.setup()
    renderWithProviders(<ResourcesView />)
    const card = within(await screen.findByRole('region', { name: 'Bookings' }))
    store.fail.next = { status: 409, code: 'ACTIVITY_HAS_RESOURCES' }

    await user.click(card.getByRole('switch', { name: 'Bookable' }))
    await user.hover(await card.findByRole('button', { name: 'Fix the value' }))

    expect(await screen.findByRole('tooltip')).toHaveTextContent('Remove the courts first.')
    expect(card.getByText('It has courts and customers find it in bookings.')).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Payment' })).toBeInTheDocument()
  })

  it('leaves only the switch on a service that is not booked, and no save button', async () => {
    const store = catalogueStore({ activities: [sauna] })
    server.use(
      meHandler(() => staffMe('centre_admin')),
      ...companyStore({ gateway: testGateway }).handlers,
      ...store.handlers,
    )
    renderWithProviders(<ResourcesView />)

    const card = within(await screen.findByRole('region', { name: 'Bookings' }))
    expect(card.getByRole('switch', { name: 'Bookable' })).not.toBeChecked()
    expect(card.getByText('No courts or bookings. A use is taken off a pass at reception.')).toBeInTheDocument()
    expect(screen.getByText('No bookings')).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Payment' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Save changes' })).not.toBeInTheDocument()
  })
})

describe('Platba online (G-P10)', () => {
  beforeEach(() => {
    mockViewport('desktop')
  })

  it('reads the gateway among the sport’s methods and saves on its own, keeping the others', async () => {
    const { user, store, card, toggle } = await renderPayment()
    expect(toggle).toBeChecked()
    expect(await card.findByText('Customers can pay by card through Comgate.')).toBeInTheDocument()

    await user.click(toggle)

    expect(card.getByText('Customers pay at reception.')).toBeInTheDocument()
    await waitFor(() => {
      expect(store.writes('PATCH', ACTIVITY_URL)).toEqual([{ paymentMethods: ['credit', 'pass', 'voucher'] }])
    })
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeDisabled()

    await user.click(toggle)
    await waitFor(() => {
      expect(store.writes('PATCH', ACTIVITY_URL)).toHaveLength(2)
    })
    expect(store.writes('PATCH', ACTIVITY_URL)[1]).toEqual({
      paymentMethods: ['gateway', 'credit', 'pass', 'voucher'],
    })
  })

  it('saves passes and vouchers each on its own, and quick switches keep each other', async () => {
    const { user, store, card } = await renderPayment()

    await user.click(card.getByRole('switch', { name: 'Passes' }))
    await user.click(card.getByRole('switch', { name: 'Vouchers' }))

    await waitFor(() => {
      expect(store.writes('PATCH', ACTIVITY_URL)).toHaveLength(2)
    })
    expect(store.writes('PATCH', ACTIVITY_URL)).toEqual([
      { paymentMethods: ['gateway', 'credit', 'voucher'] },
      { paymentMethods: ['gateway', 'credit'] },
    ])
  })

  it('"Credit payment" saves on its own, and its caption says so both ways', async () => {
    const { user, store, card } = await renderPayment()
    const credit = card.getByRole('switch', { name: 'Credit payment' })
    expect(credit).toBeChecked()
    expect(card.getByText('Customers can pay with credit.')).toBeInTheDocument()

    await user.click(credit)

    expect(card.getByText('Customers can’t pay with credit.')).toBeInTheDocument()
    await waitFor(() => {
      expect(store.writes('PATCH', ACTIVITY_URL)).toEqual([{ paymentMethods: ['gateway', 'pass', 'voucher'] }])
    })
  })

  it('says nothing is offered until a gateway is connected', async () => {
    const { card } = await renderPayment(disconnectedGateway)

    expect(await card.findByText('Offered once the gateway is connected in Company and payments.')).toBeInTheDocument()
  })

  it('returns to the field with the X when the api refuses', async () => {
    const { user, store, card, toggle } = await renderPayment()
    store.fail.next = { status: 400, code: 'VALIDATION_FAILED' }

    await user.click(toggle)

    expect(await card.findByRole('button', { name: 'Fix the value' })).toBeInTheDocument()
  })
})
