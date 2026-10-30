import { screen, within } from '@testing-library/react'

import { priceListsStore, squash2026, squash2027 } from 'src/test/mocks/priceLists.mock'
import { renderPriceLists, setUpPriceListsSuite } from 'src/test/renderPriceLists'

import type { userEvent } from '@testing-library/user-event'

type User = ReturnType<typeof userEvent.setup>

const LISTS = '/api/pricing/price-lists'
const FIGURE = /^CZK\s300$/

const openList = async (user: User, name: string) => {
  await user.click(await screen.findByRole('button', { name: /^Price list \(period\)/ }))
  const tail = screen.queryByRole('button', { name: /^Ended and archived/ })
  if (tail?.getAttribute('aria-expanded') === 'false') await user.click(tail)
  await user.click(await screen.findByRole('option', { name: new RegExp(`^${name}`) }))
}

const publish = async (user: User) => {
  await user.click(await screen.findByRole('button', { name: 'Publish changes' }))
  await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Publish' }))
}

describe('price list states', () => {
  setUpPriceListsSuite()

  it('keeps a clean published list with unpriced cells clean', async () => {
    renderPriceLists()

    expect(await screen.findByText('Published')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Save draft' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Publish changes' })).toBeDisabled()
  })

  it('shows no price, never a stale one, when no court matches the filter', async () => {
    renderPriceLists(priceListsStore([{ ...squash2027, indoorFilter: false }]))

    // The header card's "Platí pro kurty" caption and the preview's reason.
    expect(await screen.findAllByText('No court matches this selection.')).toHaveLength(2)
    expect(screen.getByText('No price')).toBeInTheDocument()
    expect(screen.queryByText(FIGURE)).not.toBeInTheDocument()
  })

  it('drops the priced answer once a cell is invalid and names the problem', async () => {
    const { user } = renderPriceLists(priceListsStore([squash2027]))
    expect(await screen.findByText(FIGURE)).toBeInTheDocument()
    const price = screen.getByRole('textbox', { name: 'Mon–Fri 7–15, Všichni' })

    await user.clear(price)
    await user.type(price, 'abc')
    await user.click(screen.getByRole('button', { name: 'Save draft' }))

    expect(await screen.findByText('Fix the errors in the form to see the price.')).toBeInTheDocument()
    expect(screen.queryByText(FIGURE)).not.toBeInTheDocument()
    expect(await screen.findByText('The form has errors. Fix the highlighted fields.')).toBeInTheDocument()
    const message = screen.getByText('Enter a price like 300 or 12.50.')
    expect(price).toHaveAttribute('aria-describedby', message.id)
    expect(price).toHaveFocus()
  })

  it('shows an archived list read-only with its lock note', async () => {
    const { user } = renderPriceLists(priceListsStore([squash2026, { ...squash2027, status: 'archived' }]))
    await openList(user, 'Squash 2027/28')

    expect(
      await screen.findByText(
        'An archived price list no longer applies and cannot be edited. You can base a new price list on it.',
      ),
    ).toBeInTheDocument()
    expect(screen.queryByRole('textbox', { name: 'Mon–Fri 7–15, Všichni' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'More price list actions' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Publish changes' })).toBeDisabled()
  })

  it('locks a list its draft replaces and opens that draft', async () => {
    const draft = { ...squash2027, supersedesId: squash2026.id }
    const { user } = renderPriceLists(priceListsStore([{ ...squash2026, supersededById: draft.id }, draft]))

    expect(await screen.findByText('This price list is being edited in the draft Squash 2027/28.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'More price list actions' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Open Squash 2027/28' }))

    expect(await screen.findByRole('textbox', { name: 'Mon–Fri 7–15, Všichni' })).toBeInTheDocument()
    expect(screen.getByText('Draft')).toBeInTheDocument()
  })

  it('archives a published list after confirming', async () => {
    const { user, store } = renderPriceLists()

    await user.click(await screen.findByRole('button', { name: 'More price list actions' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Archive price list' }))
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Archive' }))

    expect(await screen.findByText('The price list Squash 2026/27 is archived.')).toBeInTheDocument()
    expect(store.sent('POST', `${LISTS}/${squash2026.id}/archive`)).toHaveLength(1)
  })

  it('marks the court filter when a superseding list changed it', async () => {
    const draft = { ...squash2027, supersedesId: squash2026.id, validFrom: '2026-11-01', indoorFilter: false }
    const store = priceListsStore([squash2026, draft])
    store.state.failNext = { status: 409, code: 'PRICE_LIST_SUPERSEDED', details: ['filter_changed'] }
    const { user } = renderPriceLists(store)
    await openList(user, 'Squash 2027/28')

    await publish(user)

    const copy = 'The new price list must apply to the same courts as the price list it replaces.'
    expect(await screen.findByRole('alert')).toHaveTextContent(copy)
  })

  it('marks the bands the api finds without a default price', async () => {
    const store = priceListsStore([squash2027])
    store.state.failNext = { status: 400, code: 'PRICE_LIST_INCOMPLETE', details: ['0'] }
    const { user } = renderPriceLists(store)
    const price = await screen.findByRole('textbox', { name: 'Mon–Fri 7–15, Všichni' })

    await publish(user)

    expect(await screen.findByText('Every time band needs a price for the default group.')).toBeInTheDocument()
    expect(price).toHaveAttribute('aria-invalid', 'false')
    expect(store.sent('POST', `${LISTS}/${squash2027.id}/publish`)).toHaveLength(1)
  })

  it('refuses to publish a saved superseding draft that starts in the past', async () => {
    const draft = { ...squash2027, supersedesId: squash2026.id, validFrom: '2026-10-01' }
    const { user, store } = renderPriceLists(priceListsStore([squash2026, draft]))
    await openList(user, 'Squash 2027/28')

    await user.click(await screen.findByRole('button', { name: 'Publish changes' }))

    expect(await screen.findAllByText('An edited price list can start today at the earliest.')).not.toHaveLength(0)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(store.sent('POST', `${LISTS}/${draft.id}/publish`)).toHaveLength(0)
  })
})
