import { screen, within } from '@testing-library/react'

import { priceListsStore, squash2027 } from 'src/test/mocks/priceLists.mock'
import { renderPriceLists, setUpPriceListsSuite } from 'src/test/renderPriceLists'

const dialog = () => within(screen.getByRole('dialog'))

describe('BandDialog', () => {
  setUpPriceListsSuite()

  it('joins a band picked as a range to its day set, and rings both times on an overlap', async () => {
    const { user } = renderPriceLists(priceListsStore([squash2027]))
    await user.click(await screen.findByRole('button', { name: 'Add time band' }))
    expect(dialog().getByText('Click the first and the last day. Add single days with Ctrl.')).toBeVisible()

    await user.click(dialog().getByRole('button', { name: 'Friday' }))
    expect(dialog().getByText('Now click the last day.')).toBeVisible()
    await user.click(dialog().getByRole('button', { name: 'Monday' }))
    expect(dialog().getByText('Joins the rows Mon–Fri.')).toBeVisible()
    await user.type(dialog().getByLabelText('From'), '14:00')
    await user.type(dialog().getByLabelText('To'), '16:00')
    await user.click(dialog().getByRole('button', { name: 'Add' }))

    expect(await dialog().findByText('The band overlaps another band on the same day.')).toBeVisible()
    expect(dialog().getByLabelText('From')).toHaveAttribute('aria-invalid', 'true')
    expect(dialog().getByLabelText('To')).toHaveAttribute('aria-invalid', 'true')
  })

  it('says an edit stays in its rows until the days change', async () => {
    const { user } = renderPriceLists(priceListsStore([squash2027]))
    await user.click(await screen.findByRole('button', { name: 'Edit band Mon–Fri 7–15' }))
    expect(dialog().getByText('Stays in the rows Mon–Fri.')).toBeVisible()
    expect(dialog().getByRole('button', { name: 'Wednesday' })).toHaveAttribute('aria-pressed', 'true')

    await user.click(dialog().getByRole('button', { name: 'Saturday' }))
    await user.click(dialog().getByRole('button', { name: 'Saturday' }))
    await user.click(dialog().getByRole('button', { name: 'Public holidays' }))
    expect(dialog().getByText('Creates a new day set Sat + public holidays.')).toBeVisible()
    await user.click(dialog().getByRole('button', { name: 'Apply' }))

    expect(await screen.findByRole('textbox', { name: 'Sat, public holidays 7–15, Všichni' })).toHaveValue('300')
  })

  it('asks for a day before adding a day set', async () => {
    const { user } = renderPriceLists(priceListsStore([squash2027]))
    await user.click(await screen.findByRole('button', { name: 'Add day set' }))
    await user.type(dialog().getByLabelText('From'), '8:00')
    await user.type(dialog().getByLabelText('To'), '9:00')
    await user.click(dialog().getByRole('button', { name: 'Add' }))

    expect(await dialog().findByText('Choose at least one day.')).toBeVisible()
  })
})
