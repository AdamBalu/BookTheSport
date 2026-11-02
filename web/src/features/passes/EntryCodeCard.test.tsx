import { delay, HttpResponse } from 'msw'
import { screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { jihCentre, stenaCentre } from 'src/test/fixtures/centre-context'
import { ENTRY_TOKEN, entryCodeHandler } from 'src/test/mocks/passes.mock'
import { failure } from 'src/test/mocks/respond'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'

import { EntryCodeCard } from './EntryCodeCard'

const ENLARGE = { name: 'Enlarge the entry code' }

const renderCard = (centre = stenaCentre, answers?: (() => Response | Promise<Response>)[]) => {
  let asked = 0
  server.use(
    entryCodeHandler(answers as (() => Response)[] | undefined, () => {
      asked += 1
    }),
  )
  return { ...renderWithProviders(<EntryCodeCard />, { centre }), asked: () => asked }
}

describe('EntryCodeCard', () => {
  it('shows the code, its title and where to show it, asking once', async () => {
    const { asked } = renderCard()

    const code = within(await screen.findByRole('button', ENLARGE)).getByRole('img')
    expect(code.querySelector('path')).not.toBeNull()
    expect(screen.getByRole('heading', { name: 'Entry code' })).toBeInTheDocument()
    expect(screen.getByText('Show it at reception.')).toBeInTheDocument()
    expect(asked()).toBe(1)
  })

  it('enlarges in a dialog that closes again, with no second request', async () => {
    const { asked } = renderCard()
    const user = userEvent.setup()

    await user.click(await screen.findByRole('button', ENLARGE))

    const dialog = await screen.findByRole('dialog', { name: 'Entry code' })
    expect(within(dialog).getByRole('img')).toBeInTheDocument()
    expect(within(dialog).getByText('Show it at reception.')).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Close' }))
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })
    expect(asked()).toBe(1)
  })

  it('shows a square skeleton while it loads', async () => {
    renderCard(stenaCentre, [
      async () => {
        await delay('infinite')
        return HttpResponse.json({ token: ENTRY_TOKEN })
      },
    ])

    expect(await screen.findByRole('status', { name: 'Loading…' })).toBeInTheDocument()
    expect(screen.queryByRole('button', ENLARGE)).not.toBeInTheDocument()
  })

  it('says so when it fails, and tries again on request', async () => {
    const { asked } = renderCard(stenaCentre, [
      () => failure(500, 'INTERNAL'),
      () => HttpResponse.json({ token: ENTRY_TOKEN }),
    ])

    expect(await screen.findByRole('alert')).toHaveTextContent("The code couldn't be loaded.")
    expect(screen.queryByText('Show it at reception.')).not.toBeInTheDocument()
    await userEvent.setup().click(screen.getByRole('button', { name: 'Try again' }))

    expect(await screen.findByRole('button', ENLARGE)).toBeInTheDocument()
    expect(asked()).toBe(2)
  })

  it.each([
    ['Rezervace is on', jihCentre],
    ['Check-in is off', { ...stenaCentre, modules: { ...stenaCentre.modules, checkIn: false } }],
    ['Permanentky are off', { ...stenaCentre, modules: { ...stenaCentre.modules, passes: false, vouchers: true } }],
  ])('shows nothing and asks nothing where %s', async (_, centre) => {
    const { asked, container } = renderCard(centre)

    await new Promise((resolve) => {
      setTimeout(resolve, 50)
    })
    expect(container).toBeEmptyDOMElement()
    expect(asked()).toBe(0)
  })
})
