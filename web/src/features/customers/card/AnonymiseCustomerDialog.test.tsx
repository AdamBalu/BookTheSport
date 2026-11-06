import { Route, Routes } from 'react-router'
import { screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { CUSTOMER_ROUTE } from 'src/app/routes'
import { freezeDate } from 'src/test/clock'
import { creditHandlers, creditOf, payoutRefund } from 'src/test/mocks/credit.mock'
import { cardHandler, EVA_ID, evaCard } from 'src/test/mocks/customerCard.mock'
import {
  anonymiseFailsHandler,
  anonymiseHandler,
  customerCopyHandler,
  erasurePreview,
  erasurePreviewHandler,
} from 'src/test/mocks/customerData.mock'
import { meHandler, staffMe } from 'src/test/mocks/me.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'
import { mockViewport } from 'src/test/viewport'

import { CustomerCardView } from './CustomerCardView'

import type { CustomerCardDto, MeDto } from 'src/api/model'

const anonymisedCard = (fields: Partial<CustomerCardDto> = {}) =>
  evaCard('centre_admin', {
    anonymisedAt: '2026-10-04T10:00:00.000Z',
    firstName: 'Anonymizovaný',
    lastName: 'profil',
    phoneE164: null,
    groups: [],
    notes: [],
    noteCount: 0,
    debt: { owedMinor: 0, items: [] } as unknown as CustomerCardDto['debt'],
    ...fields,
  })

const renderCard = (card: () => CustomerCardDto, me: MeDto = staffMe(card().viewer.role ?? 'reception')) => {
  server.use(
    meHandler(() => me),
    cardHandler(card),
  )
  const user = userEvent.setup()
  renderWithProviders(
    <Routes>
      <Route path={CUSTOMER_ROUTE} element={<CustomerCardView />} />
    </Routes>,
    { route: `/customers/${EVA_ID}` },
  )
  return user
}

const withoutExport = (): MeDto => {
  const me = staffMe('reception')
  if (!me.staff) throw new Error('staff expected')
  return { ...me, staff: { ...me.staff, canExport: false } }
}

const openDialog = async (user: ReturnType<typeof userEvent.setup>) => {
  await screen.findByRole('heading', { name: 'Eva Svobodová', level: 1 })
  await user.click(screen.getByRole('button', { name: 'More actions' }))
  await user.click(await screen.findByRole('menuitem', { name: 'Anonymise customer' }))
  return screen.findByRole('dialog', { name: 'Anonymise this customer?' })
}

describe('anonymising and downloading from the card', () => {
  freezeDate('2026-10-30T10:00:00.000Z')
  beforeEach(() => {
    mockViewport('desktop')
  })

  describe('the menu', () => {
    const items = async (user: ReturnType<typeof userEvent.setup>) => {
      await screen.findByRole('heading', { name: 'Eva Svobodová', level: 1 })
      await user.click(screen.getByRole('button', { name: 'More actions' }))
      return (await screen.findAllByRole('menuitem')).map((item) => item.textContent)
    }

    it('offers an admin both actions', async () => {
      const user = renderCard(() => evaCard('centre_admin'))
      const labels = await items(user)
      expect(labels).toContain("Download customer's data")
      expect(labels).toContain('Anonymise customer')
    })

    it('offers reception with the permission the download only', async () => {
      const user = renderCard(() => evaCard('reception'))
      const labels = await items(user)
      expect(labels).toContain("Download customer's data")
      expect(labels).not.toContain('Anonymise customer')
    })

    it('offers reception without the permission neither', async () => {
      const user = renderCard(() => evaCard('reception'), withoutExport())
      const labels = await items(user)
      expect(labels).not.toContain("Download customer's data")
      expect(labels).not.toContain('Anonymise customer')
    })

    it('downloads the copy under the api name', async () => {
      vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:x'), revokeObjectURL: vi.fn() }))
      const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined)
      const calls: number[] = []
      server.use(customerCopyHandler(() => calls.push(1)))
      const user = renderCard(() => evaCard('centre_admin'))
      await items(user)

      await user.click(screen.getByRole('menuitem', { name: "Download customer's data" }))

      expect(await screen.findByText("The customer's data is downloaded.")).toBeInTheDocument()
      expect(calls).toHaveLength(1)
      expect((click.mock.contexts[0] as HTMLAnchorElement).download).toBe('book-a-sport-data-jih.json')
    })
  })

  describe('the dialog', () => {
    it('anonymises after the plain question; the card turns read-only with the toast', async () => {
      const bodies: unknown[] = []
      let current = evaCard('centre_admin', { debt: { owedMinor: 0, items: [] } as unknown as CustomerCardDto['debt'] })
      server.use(
        erasurePreviewHandler(() => erasurePreview()),
        anonymiseHandler((body) => {
          bodies.push(body)
          current = anonymisedCard()
        }),
      )
      const user = renderCard(() => current)
      const dialog = await openDialog(user)

      expect(await within(dialog).findByText(/Booking history and accounting records stay/)).toBeInTheDocument()
      expect(within(dialog).getByText('Eva Svobodová')).toBeInTheDocument()
      await user.click(within(dialog).getByRole('button', { name: 'Anonymise' }))

      expect(await screen.findByText('The profile is anonymised.')).toBeInTheDocument()
      expect(bodies).toEqual([{ acceptDebt: false, acceptCredit: false, acceptPass: false }])
      expect(await screen.findByRole('heading', { name: 'Anonymised profile', level: 1 })).toBeInTheDocument()
    })

    it('says one neutral line about a login, nothing of another centre', async () => {
      server.use(erasurePreviewHandler(() => erasurePreview({ hasLogin: true })))
      const user = renderCard(() => evaCard('centre_admin'))
      const dialog = await openDialog(user)

      expect(await within(dialog).findByText('The customer can no longer sign in to this profile.')).toBeInTheDocument()
      expect(dialog).not.toHaveTextContent(/centre|stays|another/i)
    })

    it('counts merged profiles', async () => {
      server.use(erasurePreviewHandler(() => erasurePreview({ mergedProfiles: 2 })))
      const user = renderCard(() => evaCard('centre_admin'))
      const dialog = await openDialog(user)

      expect(await within(dialog).findByText('2 merged profiles are anonymised too.')).toBeInTheDocument()
    })

    it('needs the debt to be left without a name first', async () => {
      const bodies: unknown[] = []
      server.use(
        erasurePreviewHandler(() => erasurePreview({ debtMinor: 18500, blockers: ['debt'] })),
        anonymiseHandler((body) => bodies.push(body)),
      )
      const user = renderCard(() => evaCard('centre_admin'))
      const dialog = await openDialog(user)

      const keep = await within(dialog).findByRole('checkbox', { name: /Keep the debt without a name/ })
      expect(keep.closest('label')).toHaveStyle({ backgroundColor: 'var(--mui-palette-background-default)' })
      expect(within(dialog).getByRole('button', { name: 'Anonymise' })).toBeDisabled()

      await user.click(keep)
      await user.click(within(dialog).getByRole('button', { name: 'Anonymise' }))

      await waitFor(() => {
        expect(bodies).toEqual([{ acceptDebt: true, acceptCredit: false, acceptPass: false }])
      })
    })

    describe('a balance and a pass (G-KC10)', () => {
      const CREDIT_LINE = /The balance of CZK\s1,240 stays on record without a name, and nobody can use it any more\./u

      it('needs the balance left without a name on purpose, with the figure from the answer, and posts nothing else', async () => {
        const bodies: unknown[] = []
        server.use(
          erasurePreviewHandler(() => erasurePreview({ creditMinor: 124000, blockers: ['credit'] })),
          anonymiseHandler((body) => bodies.push(body)),
        )
        const user = renderCard(() => evaCard('centre_admin'))
        const dialog = await openDialog(user)

        const keep = await within(dialog).findByRole('checkbox', { name: /Keep the balance without a name/ })
        expect(within(dialog).getByText(CREDIT_LINE)).toBeInTheDocument()
        expect(within(dialog).getByText(/^CZK\s1,240$/u)).toBeInTheDocument()
        expect(within(dialog).getByRole('button', { name: 'Anonymise' })).toBeDisabled()

        await user.click(keep)
        await user.click(within(dialog).getByRole('button', { name: 'Anonymise' }))

        await waitFor(() => {
          expect(bodies).toEqual([{ acceptDebt: false, acceptCredit: true, acceptPass: false }])
        })
      })

      it('with payout off offers only the tick', async () => {
        server.use(
          erasurePreviewHandler(() => erasurePreview({ creditMinor: 124000, blockers: ['credit'] })),
          ...creditHandlers(),
        )
        const user = renderCard(() => evaCard('centre_admin'))
        const dialog = await openDialog(user)

        await within(dialog).findByRole('checkbox', { name: /Keep the balance without a name/ })
        expect(within(dialog).queryByRole('button', { name: 'Pay out' })).not.toBeInTheDocument()
      })

      it('with payout on offers it, and once paid out the block is gone', async () => {
        let creditMinor = 124050
        const bodies: unknown[] = []
        server.use(
          erasurePreviewHandler(() =>
            erasurePreview({
              creditMinor,
              payoutAllowed: true,
              blockers: creditMinor > 0 ? ['credit'] : [],
            }),
          ),
          anonymiseHandler((body) => bodies.push(body)),
          ...creditHandlers({
            credit: () =>
              creditOf({ availableMinor: creditMinor, balanceMinor: creditMinor, payoutCashMinor: creditMinor + 50 }),
            payout: (body) => {
              creditMinor = 0
              return payoutRefund({ amountMinor: body.expectedMinor, tender: body.tender })
            },
          }),
        )
        const user = renderCard(() => evaCard('centre_admin'))
        const dialog = await openDialog(user)

        expect(await within(dialog).findByText('Or pay the credit out first, then anonymise.')).toBeInTheDocument()
        expect(within(dialog).getByRole('button', { name: 'Anonymise' })).toBeDisabled()
        await user.click(await within(dialog).findByRole('button', { name: 'Pay out' }))

        const payout = await screen.findByRole('dialog', { name: 'Pay out credit' })
        await user.click(within(payout).getByRole('button', { name: /Pay out CZK\s1,241/u }))

        await waitFor(
          () => {
            expect(screen.getByRole('button', { name: 'Anonymise' })).toBeEnabled()
          },
          { timeout: 5000 },
        )
        expect(within(dialog).queryByRole('checkbox')).not.toBeInTheDocument()
        await user.click(within(dialog).getByRole('button', { name: 'Anonymise' }))

        await waitFor(() => {
          expect(bodies).toEqual([{ acceptDebt: false, acceptCredit: false, acceptPass: false }])
        })
      })

      it('needs a pass of value left without a name too, each on its own', async () => {
        const bodies: unknown[] = []
        server.use(
          erasurePreviewHandler(() =>
            erasurePreview({ creditMinor: 10000, passMinor: 45000, blockers: ['credit', 'pass'] }),
          ),
          anonymiseHandler((body) => bodies.push(body)),
        )
        const user = renderCard(() => evaCard('centre_admin'))
        const dialog = await openDialog(user)

        const pass = await within(dialog).findByRole('checkbox', {
          name: /Keep the value of the passes without a name/,
        })
        expect(
          within(dialog).getByText(
            /The value of CZK\s450 stays on record without a name, and nobody can use it any more\./u,
          ),
        ).toBeInTheDocument()
        await user.click(pass)
        expect(within(dialog).getByRole('button', { name: 'Anonymise' })).toBeDisabled()

        await user.click(within(dialog).getByRole('checkbox', { name: /Keep the balance without a name/ }))
        await user.click(within(dialog).getByRole('button', { name: 'Anonymise' }))

        await waitFor(() => {
          expect(bodies).toEqual([{ acceptDebt: false, acceptCredit: true, acceptPass: true }])
        })
      })

      it('refuses while a payment runs: the balance is its own blocker, this one no tick can pass', async () => {
        server.use(
          erasurePreviewHandler(() => erasurePreview({ creditMinor: 124000, blockers: ['credit', 'pending_payment'] })),
        )
        const user = renderCard(() => evaCard('centre_admin'))
        const dialog = await openDialog(user)

        expect(
          await within(dialog).findByText('The customer has a payment in progress. Wait until it finishes.'),
        ).toBeInTheDocument()
        expect(within(dialog).queryByRole('checkbox')).not.toBeInTheDocument()
        expect(within(dialog).getByRole('button', { name: 'Anonymise' })).toBeDisabled()
      })
    })

    it('refuses while bookings are upcoming', async () => {
      server.use(erasurePreviewHandler(() => erasurePreview({ upcomingBookings: 2, blockers: ['upcoming_booking'] })))
      const user = renderCard(() => evaCard('centre_admin'))
      const dialog = await openDialog(user)

      expect(
        await within(dialog).findByText('The customer has upcoming bookings (2). Cancel them first.'),
      ).toBeInTheDocument()
      expect(within(dialog).getByRole('button', { name: 'Anonymise' })).toBeDisabled()
      expect(within(dialog).queryByText(/Booking history/)).not.toBeInTheDocument()
    })

    it('says nothing changed on a failure and shows the api refusal when there is one', async () => {
      server.use(
        erasurePreviewHandler(() => erasurePreview()),
        anonymiseFailsHandler(500, 'INTERNAL'),
      )
      const user = renderCard(() => evaCard('centre_admin'))
      const dialog = await openDialog(user)
      await within(dialog).findByText(/Booking history/)

      await user.click(within(dialog).getByRole('button', { name: 'Anonymise' }))
      expect(await within(dialog).findByRole('alert')).toHaveTextContent(
        'Anonymising failed and nothing changed. Please try again.',
      )

      server.use(anonymiseFailsHandler(409, 'ERASURE_BLOCKED'))
      await user.click(within(dialog).getByRole('button', { name: 'Anonymise' }))
      await waitFor(() => {
        expect(within(dialog).getByRole('alert')).toHaveTextContent(
          'Upcoming bookings, an unpaid fee, credit, a pass or a running payment must be dealt with first.',
        )
      })
    })
  })

  describe('the anonymised card', () => {
    it('reads as G-D3: the label, the badge with its date, and no controls', async () => {
      renderCard(() => anonymisedCard())

      expect(await screen.findByRole('heading', { name: 'Anonymised profile', level: 1 })).toBeInTheDocument()
      expect(screen.getByText('Anonymised')).toBeInTheDocument()
      expect(screen.getByText('04/10/2026')).toBeInTheDocument()
      expect(screen.queryByText('Anonymizovaný profil')).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'More actions' })).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Edit contact' })).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Add' })).not.toBeInTheDocument()
    })

    it('says nothing of "yet" when it holds no group or note', async () => {
      renderCard(() => anonymisedCard({ groups: [], notes: [] }))

      expect(await screen.findByText('Not in any group')).toBeInTheDocument()
      expect(screen.getByText('No notes')).toBeInTheDocument()
      expect(screen.queryByText(/yet$/)).not.toBeInTheDocument()
    })

    it('keeps "yet" on a live card with no group or note', async () => {
      renderCard(() => ({ ...evaCard('centre_admin'), groups: [], notes: [] }))

      expect(await screen.findByText('Not in any group yet')).toBeInTheDocument()
      expect(screen.getByText('No notes yet')).toBeInTheDocument()
    })

    it('keeps a debt as a figure, without the booking caption', async () => {
      const { debt } = evaCard()
      renderCard(() => anonymisedCard({ debt }))

      await screen.findByRole('heading', { name: 'Anonymised profile', level: 1 })
      expect(screen.getByRole('region', { name: 'Unpaid' })).toBeInTheDocument()
      expect(screen.queryByText(/online booking/i)).not.toBeInTheDocument()
    })
  })

  it('tells staff in the composer that notes are in the customer copy', async () => {
    const user = renderCard(() => evaCard('reception'))
    await screen.findByRole('heading', { name: 'Eva Svobodová', level: 1 })

    await user.click(screen.getByRole('button', { name: 'Add' }))

    expect(await screen.findByText('The customer may ask for a copy of their data.')).toBeInTheDocument()
  })
})
