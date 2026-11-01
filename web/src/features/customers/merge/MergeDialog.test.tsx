import { generatePath, Route, Routes } from 'react-router'
import { screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { CUSTOMER_ROUTE } from 'src/app/routes'
import { CustomerCardView } from 'src/features/customers/card/CustomerCardView'
import { freezeDate } from 'src/test/clock'
import { cardHandler, EVA_ID, evaCard } from 'src/test/mocks/customerCard.mock'
import { mergeHandler, preview, previewHandler, side } from 'src/test/mocks/customersList.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'
import { mockViewport } from 'src/test/viewport'

import { MergeDialog } from './MergeDialog'

import type { ProfileSideDto } from 'src/api/model'

const tomas = side('301', { createdAt: '2024-01-03T09:00:00.000Z' })
const tomasLater = side('302', {
  firstName: 'Tomas',
  lastName: 'Dvorak',
  email: 'tomas.dvorak@example.cz',
  createdAt: '2026-09-02T09:00:00.000Z',
})
const karel = side('401', { firstName: 'Karel', lastName: 'Svoboda', hasAccount: true })
const karelToo = side('402', { firstName: 'Karel', lastName: 'Svoboda', hasAccount: true })

const sides =
  (...list: ProfileSideDto[]) =>
  (id: string) => {
    const found = list.find((one) => one.id === id)
    if (!found) throw new Error(`no side ${id}`)
    return found
  }

const renderDialog = (pair: readonly [ProfileSideDto, ProfileSideDto]) => {
  const user = userEvent.setup()
  renderWithProviders(<MergeDialog open pair={pair} onClose={() => undefined} />)
  return user
}

describe('MergeDialog', () => {
  freezeDate('2026-10-30T10:00:00.000Z')
  beforeEach(() => {
    mockViewport('desktop')
  })

  it('lets staff choose the survivor when neither has an account, and the preview follows the choice', async () => {
    const asked: string[] = []
    const of = sides(tomas, tomasLater)
    server.use(
      previewHandler((survivorId, duplicateId) => {
        asked.push(`${survivorId}>${duplicateId}`)
        const survivor = of(survivorId)
        return preview(survivor, of(duplicateId), {
          moves: { bookings: survivor.id === tomas.id ? 3 : 2, orders: 3, memberships: 0, notes: 0, watches: 0 },
          fills: survivor.id === tomas.id ? ['email'] : [],
        })
      }),
    )
    const user = renderDialog([tomas, tomasLater])
    const dialog = await screen.findByRole('dialog', { name: 'Merge profiles' })

    expect(await within(dialog).findByText('Moving to Tomáš Černý')).toBeInTheDocument()
    expect(within(dialog).getByText('Neither profile has an account. Choose the one that stays.')).toBeInTheDocument()
    expect(within(dialog).getByText('The e-mail tomas.dvorak@example.cz is added')).toBeInTheDocument()
    expect(within(dialog).getByText('Tomáš Černý has no e-mail.')).toBeInTheDocument()
    expect(within(dialog).getAllByText(/^No account · created at the desk on/)).toHaveLength(2)

    await user.click(within(dialog).getByRole('radio', { name: 'Tomas Dvorak' }))
    expect(await within(dialog).findByText('Moving to Tomas Dvorak')).toBeInTheDocument()
    expect(within(dialog).getByRole('radio', { name: 'Tomas Dvorak' })).toBeChecked()
    expect(within(dialog).queryByText('What else changes')).not.toBeInTheDocument()
    expect(within(dialog).getByText(/You will no longer find Tomáš Černý/)).toBeInTheDocument()
    expect(asked).toEqual([`${tomas.id}>${tomasLater.id}`, `${tomasLater.id}>${tomas.id}`])
  })

  it("shows the products' counts and the credit that moves, a zero row included", async () => {
    server.use(
      previewHandler(() =>
        preview(tomas, tomasLater, {
          moves: {
            bookings: 1,
            memberships: 0,
            notes: 0,
            watches: 0,
            passes: 2,
            productMemberships: 1,
            vouchers: 0,
            codeRedemptions: 3,
            creditMinor: 63050,
          },
        }),
      ),
    )
    renderDialog([tomas, tomasLater])
    const dialog = await screen.findByRole('dialog', { name: 'Merge profiles' })
    const row = async (name: string) => (await within(dialog).findByText(name)).parentElement

    expect(await row('Passes')).toHaveTextContent(/2$/)
    expect(await row('Memberships')).toHaveTextContent(/1$/)
    expect(await row('Vouchers bought')).toHaveTextContent(/0$/)
    expect(await row('Discount codes used')).toHaveTextContent(/3$/)
    expect(await row('Credit')).toHaveTextContent(/CZK\s630\.50$/u)
  })

  it('lists the revoked membership and the carried block only when they apply', async () => {
    server.use(previewHandler(() => preview(tomas, tomasLater, { revokedMemberships: 1, carriesBlock: true })))
    renderDialog([tomas, tomasLater])
    const dialog = await screen.findByRole('dialog', { name: 'Merge profiles' })

    expect(await within(dialog).findByText('1 group membership ends')).toBeInTheDocument()
    expect(within(dialog).getByText('The online booking block carries over')).toBeInTheDocument()
    expect(within(dialog).queryByText(/is added$/)).not.toBeInTheDocument()
  })

  it('refuses two signed-in profiles: the explanation, Close and a disabled merge', async () => {
    server.use(previewHandler(() => preview(karel, karelToo, { allowed: false, refusal: 'both_signed_in', moves: {} })))
    renderDialog([karel, karelToo])
    const dialog = await screen.findByRole('dialog', { name: 'Merge profiles' })

    expect(await within(dialog).findByText('These profiles cannot be merged')).toBeInTheDocument()
    expect(within(dialog).getAllByText('Has an account')).toHaveLength(2)
    expect(within(dialog).getByRole('button', { name: 'Merge profiles' })).toBeDisabled()
    expect(within(dialog).getAllByRole('button', { name: 'Close' })).toHaveLength(2)
    expect(within(dialog).queryByText(/^Moving to/)).not.toBeInTheDocument()
  })
})

describe('merging from the card', () => {
  freezeDate('2026-10-30T10:00:00.000Z')
  beforeEach(() => {
    mockViewport('desktop')
  })

  it('offers "Merge profiles" for the duplicate and opens the survivor after merging into it', async () => {
    const account = side('108', { firstName: 'Eva', lastName: 'Svobodová', hasAccount: true })
    const merges: string[] = []
    server.use(
      cardHandler(() => evaCard('reception', { duplicates: [account] })),
      previewHandler(() =>
        preview(account, { ...account, id: EVA_ID, hasAccount: false, firstName: 'Eva', lastName: 'Svobodová' }),
      ),
      mergeHandler((survivorId, body) => merges.push(`${survivorId}>${body.duplicateId}`)),
    )
    const user = userEvent.setup()
    renderWithProviders(
      <Routes>
        <Route path={CUSTOMER_ROUTE} element={<CustomerCardView />} />
      </Routes>,
      { route: generatePath(CUSTOMER_ROUTE, { customerId: EVA_ID }) },
    )

    await user.click(await screen.findByRole('button', { name: 'Merge profiles · Eva Svobodová' }))
    const dialog = await screen.findByRole('dialog', { name: 'Merge profiles' })
    await within(dialog).findByText('Moving to Eva Svobodová')
    await user.click(within(dialog).getByRole('button', { name: 'Merge profiles' }))

    await waitFor(() => {
      expect(merges).toEqual([`${account.id}>${EVA_ID}`])
    })
    expect(await screen.findByText('Eva Svobodová is merged into Eva Svobodová.')).toBeInTheDocument()
  })

  it('hides the merge controls from a support viewer', async () => {
    const account = side('108', { hasAccount: true })
    server.use(
      cardHandler(() => evaCard('reception', { duplicates: [account], viewer: { support: true, role: null } })),
    )
    renderWithProviders(
      <Routes>
        <Route path={CUSTOMER_ROUTE} element={<CustomerCardView />} />
      </Routes>,
      { route: generatePath(CUSTOMER_ROUTE, { customerId: EVA_ID }) },
    )
    expect(await screen.findByText('Possible duplicate profile')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Merge profiles/ })).not.toBeInTheDocument()
  })
})
