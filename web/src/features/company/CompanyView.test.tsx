import { act, screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { RequireStaff } from 'src/auth/RequireStaff'
import { companyStore, disconnectedGateway, jihCompany, testGateway } from 'src/test/mocks/company.mock'
import { meHandler, staffMe } from 'src/test/mocks/me.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'
import { mockViewport } from 'src/test/viewport'

import { CompanyView } from './CompanyView'

type Seed = Parameters<typeof companyStore>[0]

const renderCompany = ({ role = 'centre_admin', ...seed }: Seed & { role?: 'centre_admin' | 'reception' } = {}) => {
  const store = companyStore(seed)
  server.use(
    meHandler(() => staffMe(role)),
    ...store.handlers,
  )
  const user = userEvent.setup()
  renderWithProviders(
    <RequireStaff minRole="centre_admin">
      <CompanyView />
    </RequireStaff>,
  )
  return { user, store }
}

const page = () => screen.findByRole('region', { name: 'Company details' })
const writes = (store: ReturnType<typeof companyStore>, method: string, url: string) =>
  store.requests.filter((request) => request.method === method && request.url === url).map((request) => request.body)
const statusOf = (input: HTMLElement) => {
  // The field's frame or the cell's anchor: the closest ancestor that holds a status.
  let scope = input.parentElement
  while (scope && !within(scope).queryByRole('status')) scope = scope.parentElement
  if (!scope) throw new Error('No status around the field')
  return within(scope).getByRole('status')
}

describe('CompanyView', () => {
  beforeEach(() => {
    mockViewport('desktop')
  })

  it('reads the company, the three series, the rates, the mask and what Comgate offers', async () => {
    const { store } = renderCompany()

    await page()
    expect(screen.getByRole('textbox', { name: 'Legal name' })).toHaveValue('Sportcentrum Jih s.r.o.')
    expect(screen.getByRole('textbox', { name: 'Street and number' })).toHaveValue('Jižní 1234/5')
    expect(screen.getByRole('textbox', { name: 'Postcode and city' })).toHaveValue('639 00 Brno')
    expect(screen.getByText('Next: JIH-2026-000123')).toBeInTheDocument()
    expect(screen.getByText('Next: F2026-0033')).toBeInTheDocument()
    expect(screen.getByText('Next: O2026-0007')).toBeInTheDocument()
    expect(screen.getByText('12%')).toBeInTheDocument()
    expect(screen.getByText('21%')).toBeInTheDocument()
    expect(screen.getByText('•••• 3456')).toBeInTheDocument()
    expect(screen.getByText('Test mode')).toBeInTheDocument()
    expect(screen.queryByText('Live')).not.toBeInTheDocument()
    expect(screen.getByText('https://jih.bookthesport.test/api/payments/comgate/notify')).toBeInTheDocument()
    expect(screen.getByText('203.0.113.10')).toBeInTheDocument()

    const methods = screen.getByRole('region', { name: 'Payment methods offered' })
    expect(await within(methods).findByText('Payment cards')).toBeInTheDocument()
    expect(within(methods).getByText('Google Pay')).toBeInTheDocument()
    expect(within(methods).getByText('Apple Pay')).toBeInTheDocument()
    expect(within(methods).getByText('Bank transfer')).toBeInTheDocument()
    expect(within(methods).queryByRole('checkbox')).not.toBeInTheDocument()
    expect(writes(store, 'POST', '/api/payment-gateway/test')).toHaveLength(1)
  })

  it('is closed to reception', async () => {
    const { store } = renderCompany({ role: 'reception' })

    await waitFor(() => {
      expect(screen.queryByRole('heading', { name: 'Company and payments', level: 1 })).not.toBeInTheDocument()
    })
    expect(store.requests).toHaveLength(0)
  })

  it('offers no method list and asks nothing of Comgate while disconnected, and keeps the setup block', async () => {
    const { store } = renderCompany({ gateway: disconnectedGateway })

    await page()
    expect(screen.getByText('Not connected')).toBeInTheDocument()
    expect(screen.getByText('They appear once the gateway is connected.')).toBeInTheDocument()
    expect(screen.getByText('203.0.113.10')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Connect Comgate' })).toBeEnabled()
    expect(writes(store, 'POST', '/api/payment-gateway/test')).toHaveLength(0)
  })

  it('names what is missing, keeps the gateway shut, and lets the banner go with the last required field', async () => {
    const { user, store } = renderCompany({
      company: { ...jihCompany, ico: null, addressLines: [], complete: false },
      gateway: disconnectedGateway,
    })

    await page()
    expect(
      screen.getByText(
        'Add the company ID and registered address. Without them, payments cannot be taken and documents cannot be issued.',
      ),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Connect Comgate' })).toBeDisabled()

    await user.type(screen.getByRole('textbox', { name: 'Company ID' }), '12345678')
    await user.tab()
    expect(await screen.findByText(/^Add the registered address\. Without it,/)).toBeInTheDocument()
    await user.type(screen.getByRole('textbox', { name: 'Street and number' }), 'Nová 1')
    await user.tab()

    await waitFor(() => {
      expect(screen.queryByText(/Without them, payments cannot/)).not.toBeInTheDocument()
    })
    expect(screen.getByRole('button', { name: 'Connect Comgate' })).toBeEnabled()
    expect(writes(store, 'PATCH', '/api/company')).toEqual([{ ico: '12345678' }, { addressLines: ['Nová 1'] }])
  })

  it('saves one field on blur with a check, and an unchanged field not at all', async () => {
    const { user, store } = renderCompany()
    await page()
    const legalName = screen.getByRole('textbox', { name: 'Legal name' })

    await user.click(legalName)
    await user.tab()
    expect(writes(store, 'PATCH', '/api/company')).toHaveLength(0)

    await user.clear(legalName)
    await user.type(legalName, 'Nové jméno s.r.o.{Enter}')

    await waitFor(() => {
      expect(writes(store, 'PATCH', '/api/company')).toEqual([{ legalName: 'Nové jméno s.r.o.' }])
    })
    await waitFor(() => {
      expect(statusOf(legalName)).toHaveTextContent('Saved')
    })
    expect(screen.queryByRole('button', { name: /save/i })).not.toBeInTheDocument()
  })

  it('sends both address lines from either field and keeps the street first', async () => {
    const { user, store } = renderCompany()
    await page()
    const city = screen.getByRole('textbox', { name: 'Postcode and city' })

    await user.clear(city)
    await user.type(city, '110 00 Praha')
    await user.tab()
    await waitFor(() => {
      expect(writes(store, 'PATCH', '/api/company')).toEqual([{ addressLines: ['Jižní 1234/5', '110 00 Praha'] }])
    })

    const street = screen.getByRole('textbox', { name: 'Street and number' })
    await user.clear(street)
    await user.tab()
    await waitFor(() => {
      expect(street).toHaveAttribute('aria-invalid', 'true')
    })
    expect(writes(store, 'PATCH', '/api/company')).toHaveLength(1)
    expect(statusOf(street)).toHaveTextContent('Add the street and number.')
  })

  it('refuses a malformed company ID in the field, without a request', async () => {
    const { user, store } = renderCompany()
    await page()
    const ico = screen.getByRole('textbox', { name: 'Company ID' })

    await user.clear(ico)
    await user.type(ico, '123')
    await user.tab()

    await waitFor(() => {
      expect(ico).toHaveAttribute('aria-invalid', 'true')
    })
    expect(writes(store, 'PATCH', '/api/company')).toHaveLength(0)
    expect(statusOf(ico)).toHaveTextContent('A company ID has 8 digits.')
  })

  it('takes digits only in a next number and shows the X with the reason for a lower one', async () => {
    const { user, store } = renderCompany()
    await page()
    const next = screen.getByRole('textbox', { name: 'Invoices: next number' })
    expect(next).toHaveAttribute('inputmode', 'numeric')

    await user.clear(next)
    await user.type(next, 'x3y0z')
    expect(next).toHaveValue('30')
    await user.tab()

    await waitFor(() => {
      expect(next).toHaveAttribute('aria-invalid', 'true')
    })
    expect(writes(store, 'PATCH', '/api/number-series/invoice')).toEqual([{ nextNumber: 30 }])
    expect(statusOf(next)).toHaveTextContent(/cannot go down/)
    expect(screen.getByText('Next: F2026-0033')).toBeInTheDocument()
  })

  it('moves the "Next" caption with a saved number and pattern, and reports a bad pattern', async () => {
    const { user, store } = renderCompany()
    await page()
    const next = screen.getByRole('textbox', { name: 'Credit notes: next number' })
    await user.clear(next)
    await user.type(next, '50')
    await user.tab()
    expect(await screen.findByText('Next: O2026-0050')).toBeInTheDocument()

    const pattern = screen.getByRole('textbox', { name: 'Credit notes: pattern' })
    await user.clear(pattern)
    await user.type(pattern, 'O-{{N}')
    await user.tab()
    await waitFor(() => {
      expect(pattern).toHaveValue('O-{N}')
    })
    expect(await screen.findByText('Next: O-50')).toBeInTheDocument()

    await user.clear(pattern)
    await user.type(pattern, 'bad')
    await user.tab()
    await waitFor(() => {
      expect(pattern).toHaveAttribute('aria-invalid', 'true')
    })
    expect(writes(store, 'PATCH', '/api/number-series/credit_note')).toHaveLength(3)
  })

  it('hides the rates of a non-payer as the switch saves', async () => {
    const { user, store } = renderCompany()
    await page()

    await user.click(screen.getByRole('switch', { name: 'VAT payer' }))

    expect(screen.queryByText('12%')).not.toBeInTheDocument()
    expect(screen.getByText('Currency CZK')).toBeInTheDocument()
    await waitFor(() => {
      expect(writes(store, 'PATCH', '/api/company')).toEqual([{ vatPayer: false }])
    })
  })

  it('shows a currency’s rates without naming what they apply to where the drawing’s reading does not hold', async () => {
    renderCompany({ company: { ...jihCompany, currency: 'EUR' } })
    await page()

    expect(screen.getByText('Rates')).toBeInTheDocument()
    expect(screen.getByText('23%, 19%, 5%, 0%')).toBeInTheDocument()
    expect(screen.queryByText('Sports services')).not.toBeInTheDocument()
  })

  it('says live is not allowed and keeps the way there off', async () => {
    const { store } = renderCompany()
    await page()

    expect(screen.getByText('Live payments are not allowed yet')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Switch to live' })).toBeDisabled()
    expect(writes(store, 'PATCH', '/api/payment-gateway/mode')).toHaveLength(0)
  })

  it('says what going live takes back, in one sentence, and switches only once confirmed', async () => {
    const { user, store } = renderCompany({ gateway: { ...testGateway, liveAllowed: true } })
    await page()
    store.control.preview = { futureBookingCount: 2, debtCount: 1, creditMinor: 75000, holdingCount: 3 }

    await user.click(screen.getByRole('button', { name: 'Switch to live' }))

    const dialog = await screen.findByRole('dialog', { name: 'Switch to live?' })
    expect(
      await within(dialog).findByText(
        /^Test payments are taken back: upcoming bookings to pay again 2, debts owed again 1, credit removed .*750.*, passes, vouchers and memberships voided 3.$/,
      ),
    ).toBeInTheDocument()
    expect(writes(store, 'PATCH', '/api/payment-gateway/mode')).toHaveLength(0)

    await user.click(within(dialog).getByRole('button', { name: 'Switch to live' }))

    expect(await screen.findByText('The gateway is live. It can no longer go back to test.')).toBeInTheDocument()
    expect(screen.getByText('Live')).toBeInTheDocument()
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Switch to live' })).not.toBeInTheDocument()
    })
    expect(writes(store, 'PATCH', '/api/payment-gateway/mode')).toEqual([{ testMode: false }])
  })

  it('does not switch when going live is cancelled, nor when the figures fail to load', async () => {
    const { user, store } = renderCompany({ gateway: { ...testGateway, liveAllowed: true } })
    await page()

    await user.click(screen.getByRole('button', { name: 'Switch to live' }))
    const dialog = await screen.findByRole('dialog', { name: 'Switch to live?' })
    await within(dialog).findByText(/^Test payments are taken back/)
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })

    store.control.previewFails = true
    await user.click(screen.getByRole('button', { name: 'Switch to live' }))
    const failed = await screen.findByRole('dialog', { name: 'Switch to live?' })
    expect(
      await within(failed).findByText('Could not load what will be taken back. Please try again.'),
    ).toBeInTheDocument()
    expect(within(failed).getByRole('button', { name: 'Switch to live' })).toBeDisabled()
    expect(writes(store, 'PATCH', '/api/payment-gateway/mode')).toHaveLength(0)
  })

  it('asks again when the figures failed to load, and the switch opens once they do', async () => {
    const { user, store } = renderCompany({ gateway: { ...testGateway, liveAllowed: true } })
    await page()
    store.control.previewFails = true

    await user.click(screen.getByRole('button', { name: 'Switch to live' }))
    const dialog = await screen.findByRole('dialog', { name: 'Switch to live?' })
    await within(dialog).findByText('Could not load what will be taken back. Please try again.')
    expect(within(dialog).getByRole('button', { name: 'Switch to live' })).toBeDisabled()

    store.control.previewFails = false
    await user.click(within(dialog).getByRole('button', { name: 'Reload' }))

    await within(dialog).findByText(/^Test payments are taken back/)
    expect(within(dialog).getByRole('button', { name: 'Switch to live' })).toBeEnabled()
    expect(writes(store, 'PATCH', '/api/payment-gateway/mode')).toHaveLength(0)
  })

  it('a live gateway only says so: there is no way back to test', async () => {
    const live = {
      ...testGateway,
      liveAllowed: true,
      account: testGateway.account && { ...testGateway.account, testMode: false },
    }
    renderCompany({ gateway: live })
    await page()

    expect(screen.getByText('The gateway is live. It can no longer go back to test.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Switch to/ })).not.toBeInTheDocument()
  })

  it('verifies the credentials together, shows only the mask afterwards, and asks Comgate again', async () => {
    const { user, store } = renderCompany({ gateway: disconnectedGateway })
    await page()
    let letGo: () => void = () => undefined
    store.control.holdCredentials = new Promise<void>((resolve) => {
      letGo = resolve
    })

    await user.click(screen.getByRole('button', { name: 'Connect Comgate' }))
    const dialog = await screen.findByRole('dialog', { name: 'Connect Comgate' })
    await user.click(within(dialog).getByRole('button', { name: 'Verify and save' }))
    expect(await within(dialog).findByText('Enter the Merchant ID from the Comgate portal.')).toBeInTheDocument()
    expect(within(dialog).getByText('Enter the secret key.')).toBeInTheDocument()

    await user.type(within(dialog).getByRole('textbox', { name: 'Merchant ID' }), 'merchant-123456')
    const secret = within(dialog).getByLabelText('Secret key')
    expect(secret).toHaveAttribute('type', 'password')
    await user.type(secret, 'the-secret-value')
    await user.click(within(dialog).getByRole('button', { name: 'Verify and save' }))

    expect(await within(dialog).findByRole('button', { name: 'Verifying…' })).toHaveAttribute('aria-busy', 'true')
    act(() => {
      letGo()
    })

    expect(await screen.findByText('•••• 3456')).toBeInTheDocument()
    expect(await screen.findByText('The keys are verified and saved.')).toBeInTheDocument()
    expect(screen.queryByText('merchant-123456')).not.toBeInTheDocument()
    expect(screen.queryByDisplayValue('the-secret-value')).not.toBeInTheDocument()
    expect(writes(store, 'PUT', '/api/payment-gateway')).toEqual([
      { merchantId: 'merchant-123456', secret: 'the-secret-value' },
    ])
    await waitFor(() => {
      expect(writes(store, 'POST', '/api/payment-gateway/test')).toHaveLength(1)
    })
    expect(await screen.findByText('Payment cards')).toBeInTheDocument()
  })

  it('keeps the dialog and the old keys when Comgate refuses, and forgets the typed secret on close', async () => {
    const { user, store } = renderCompany()
    await page()
    store.control.refuseNextCredentials = { status: 400, code: 'GATEWAY_CREDENTIALS_REJECTED' }

    await user.click(screen.getByRole('button', { name: 'Change keys' }))
    const dialog = await screen.findByRole('dialog', { name: 'Change Comgate keys' })
    await user.type(within(dialog).getByRole('textbox', { name: 'Merchant ID' }), 'other-1')
    await user.type(within(dialog).getByLabelText('Secret key'), 'wrong-secret')
    await user.click(within(dialog).getByRole('button', { name: 'Verify and save' }))

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(/Comgate refused/)
    expect(within(dialog).getByLabelText('Secret key')).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByText('•••• 3456')).toBeInTheDocument()

    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })
    await user.click(screen.getByRole('button', { name: 'Change keys' }))
    const again = await screen.findByRole('dialog', { name: 'Change Comgate keys' })
    expect(within(again).getByLabelText('Secret key')).toHaveValue('')
    expect(within(again).queryByRole('alert')).not.toBeInTheDocument()
  })

  it('says so when the gateway does not answer the credentials, without a refusal', async () => {
    const { user, store } = renderCompany()
    await page()
    store.control.refuseNextCredentials = { status: 502, code: 'GATEWAY_UNAVAILABLE' }

    await user.click(screen.getByRole('button', { name: 'Change keys' }))
    const dialog = await screen.findByRole('dialog', { name: 'Change Comgate keys' })
    await user.type(within(dialog).getByRole('textbox', { name: 'Merchant ID' }), 'other-1')
    await user.type(within(dialog).getByLabelText('Secret key'), 'any-secret')
    await user.click(within(dialog).getByRole('button', { name: 'Verify and save' }))

    expect(await screen.findByText(/gateway is not answering/i)).toBeInTheDocument()
    expect(within(dialog).queryByRole('alert')).not.toBeInTheDocument()
  })

  it('reads a refused test answer and asks again on request', async () => {
    const { user, store } = renderCompany({ test: { ok: false, methods: [] } })
    await page()
    const methods = screen.getByRole('region', { name: 'Payment methods offered' })

    expect(await within(methods).findByRole('alert')).toHaveTextContent(/Comgate refused/)
    expect(within(methods).queryByText('Payment cards')).not.toBeInTheDocument()

    store.db.test = { ok: true, methods: ['CARD_CZ_COMGATE', 'LATER_TWISTO'] }
    await user.click(within(methods).getByRole('button', { name: 'Verify again' }))

    expect(await within(methods).findByText('Payment cards')).toBeInTheDocument()
    expect(within(methods).getByText('LATER_TWISTO')).toBeInTheDocument()
    expect(within(methods).queryByRole('alert')).not.toBeInTheDocument()
  })

  it('disconnects after one confirmation and returns to the setup block', async () => {
    const { user, store } = renderCompany()
    await page()

    await user.click(screen.getByRole('button', { name: 'Disconnect' }))
    const dialog = await screen.findByRole('dialog', { name: 'Disconnect Comgate?' })
    expect(within(dialog).getByText(/already under way will finish/)).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Disconnect' }))

    expect(await screen.findByText('Not connected')).toBeInTheDocument()
    expect(screen.queryByText('•••• 3456')).not.toBeInTheDocument()
    expect(screen.getByText('203.0.113.10')).toBeInTheDocument()
    expect(store.requests.filter((request) => request.method === 'DELETE')).toHaveLength(1)
  })

  it('copies a setup value and says it did', async () => {
    const { user } = renderCompany()
    await page()
    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()

    await user.click(screen.getByRole('button', { name: 'Copy: Our server’s IP address' }))

    expect(writeText).toHaveBeenCalledWith('203.0.113.10')
    expect(await screen.findByRole('button', { name: 'Copied: Our server’s IP address' })).toBeInTheDocument()
  })
})
