import { Link, Route, Routes, useLocation, useNavigate, useParams } from 'react-router'
import { vi } from 'vitest'
import { act, screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { CUSTOMER_ROUTE, CUSTOMERS_ROUTE } from 'src/app/routes'
import { CustomerSearchField } from 'src/components/customer-search/CustomerSearchField'
import { freezeDate } from 'src/test/clock'
import { retentionHandlers } from 'src/test/mocks/customerData.mock'
import { groupsStore, studenti } from 'src/test/mocks/customerGroups.mock'
import { novaHits, searchHandler, walkInHandler } from 'src/test/mocks/customers.mock'
import {
  dismissHandler,
  duplicatesHandler,
  evaRow,
  janaRow,
  listHandler,
  listRows,
  mergeFailsHandler,
  mergeHandler,
  page,
  pairs,
  preview,
  previewHandler,
  row,
  tomasAccount,
  tomasDesk,
} from 'src/test/mocks/customersList.mock'
import { meHandler, staffMe, supportMe } from 'src/test/mocks/me.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'
import { mockViewport } from 'src/test/viewport'

import { CustomersListView } from './CustomersListView'

import type { CustomerListQueryDto, MeDto } from 'src/api/model'

const Card = () => (
  <>
    <p>Card {useParams().customerId}</p>
    <Link to={CUSTOMERS_ROUTE}>Back to the list</Link>
  </>
)

const Place = () => {
  const location = useLocation()
  const navigate = useNavigate()
  return (
    <>
      <output aria-label="Address">{location.search}</output>
      <output aria-label="History state">{JSON.stringify(location.state)}</output>
      <button
        onClick={() => {
          void navigate(-1)
        }}
      >
        Back
      </button>
    </>
  )
}

const renderList = ({ me = staffMe('centre_admin'), route = CUSTOMERS_ROUTE }: { me?: MeDto; route?: string } = {}) => {
  server.use(
    meHandler(() => me),
    ...groupsStore().handlers,
    ...retentionHandlers({ anonymiseAfterMonths: 36, nextRunCount: 3 }, () => 0),
  )
  const user = userEvent.setup()
  renderWithProviders(
    <Routes>
      <Route path="/start" element={<CustomerSearchField />} />
      <Route
        path={CUSTOMERS_ROUTE}
        element={
          <>
            <Place />
            <CustomersListView />
          </>
        }
      />
      <Route path={CUSTOMER_ROUTE} element={<Card />} />
    </Routes>,
    { route },
  )
  return user
}

const table = () => screen.findByRole('table', { name: 'Customers' })

const address = () => screen.getByRole('status', { name: 'Address' })

const PAGE_SIZE = 50

// A list of `total` customers paged the way the api pages it: past the end there are no rows, only the total.
const pagedList = (total: number) => (body: CustomerListQueryDto) => {
  const pageNumber = body.pageNumber ?? 0
  const pageCount = Math.ceil(total / PAGE_SIZE)
  const from = pageNumber * PAGE_SIZE
  const size = Math.max(Math.min(PAGE_SIZE, total - from), 0)
  const data = Array.from({ length: size }, (_, index) =>
    row(String(500 + index), { firstName: 'Row', lastName: String(from + index + 1) }),
  )
  return page(data, { pageNumber, pageCount, total })
}

const pagedBodies = (total: number) => {
  const bodies: CustomerListQueryDto[] = []
  server.use(
    listHandler(pagedList(total), (body) => bodies.push(body)),
    duplicatesHandler(() => pairs(0)),
  )
  return bodies
}

const filip = row('300', { firstName: 'Filip', lastName: 'Novotný', phoneE164: '+420721640115', creditMinor: 24000 })

describe('CustomersListView on a phone (G-KC6)', () => {
  it('keeps the cards on a phone with the same pager under them, the current page alone between the ends', async () => {
    Element.prototype.scrollIntoView = vi.fn()
    pagedBodies(12_345)
    mockViewport('phone')
    const user = renderList({ route: `${CUSTOMERS_ROUTE}?page=100` })
    const pager = await screen.findByRole('navigation', { name: 'Pages' })

    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Row 4951/u })).toBeInTheDocument()
    const pages = within(pager)
      .getAllByRole('button')
      .map((button) => button.getAttribute('aria-label'))
    expect(pages).toEqual(['Previous page', 'Page 1', 'Page 100', 'Page 247', 'Next page'])

    await user.click(within(pager).getByRole('button', { name: 'Next page' }))
    expect(await screen.findByRole('link', { name: /Row 5001/u })).toBeInTheDocument()
    expect(address()).toHaveTextContent('?page=101')
  })

  it('a row is who, the contact and the credit, and opens the card', async () => {
    server.use(
      listHandler(() => page([filip])),
      duplicatesHandler(() => pairs(0)),
    )
    mockViewport('phone')
    renderList()
    const link = await screen.findByRole('link', { name: /Filip Novotný/u })

    expect(link).toHaveTextContent('+420 721 640 115')
    expect(link).toHaveTextContent(/CZK.240/u)
    expect(link.getAttribute('href')).toContain(filip.id)
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
  })
})

describe('CustomersListView pager (G-L1)', () => {
  const scrolled = vi.fn()

  beforeEach(() => {
    mockViewport('desktop')
    scrolled.mockClear()
    Element.prototype.scrollIntoView = scrolled
  })

  it('shows the range, previous and next, and the page numbers with a gap', async () => {
    pagedBodies(12_345)
    renderList({ route: `${CUSTOMERS_ROUTE}?page=100` })

    const pager = await screen.findByRole('navigation', { name: 'Pages' })
    expect(screen.getByText('4,951–5,000 of 12,345')).toBeInTheDocument()
    const pages = within(pager)
      .getAllByRole('button')
      .map((button) => button.getAttribute('aria-label'))
    expect(pages).toEqual(['Previous page', 'Page 1', 'Page 99', 'Page 100', 'Page 101', 'Page 247', 'Next page'])
    expect(within(pager).getByRole('button', { name: 'Page 100' })).toHaveAttribute('aria-current', 'page')
    expect(within(pager).getAllByText('…')).toHaveLength(2)
  })

  it('moves to a page: the request, the address, the range, and up to the top of the table', async () => {
    const bodies = pagedBodies(120)
    const user = renderList()
    const pager = await screen.findByRole('navigation', { name: 'Pages' })
    expect(within(pager).getByRole('button', { name: 'Previous page' })).toBeDisabled()
    expect(screen.getByText('1–50 of 120')).toBeInTheDocument()

    await user.click(within(pager).getByRole('button', { name: 'Page 2' }))
    expect(await screen.findByRole('link', { name: 'Row 51' })).toBeInTheDocument()
    expect(screen.getByText('51–100 of 120')).toBeInTheDocument()
    expect(address()).toHaveTextContent('?page=2')
    expect(bodies.at(-1)).toEqual({ pageSize: 50, pageNumber: 1 })
    expect(scrolled).toHaveBeenCalledTimes(1)
    expect(within(screen.getByRole('table')).getAllByRole('row')).toHaveLength(51)

    await user.click(within(pager).getByRole('button', { name: 'Next page' }))
    expect(await screen.findByRole('link', { name: 'Row 101' })).toBeInTheDocument()
    expect(screen.getByText('101–120 of 120')).toBeInTheDocument()
    expect(within(pager).getByRole('button', { name: 'Next page' })).toBeDisabled()
  })

  it('opens the page and the group from the address, as a reload or a shared link does', async () => {
    const bodies = pagedBodies(120)
    renderList({ route: `${CUSTOMERS_ROUTE}?page=3&group=${studenti.id}` })

    expect(await screen.findByRole('link', { name: 'Row 101' })).toBeInTheDocument()
    expect(bodies[0]).toEqual({ groupId: studenti.id, pageSize: 50, pageNumber: 2 })
    expect(await screen.findByRole('button', { name: 'Customer group: Studenti' })).toBeInTheDocument()
  })

  it.each(['abc', '0', '-2', '1.5', '99999999'])(
    'reads the page %s in the address as the first page',
    async (value) => {
      const bodies = pagedBodies(120)
      renderList({ route: `${CUSTOMERS_ROUTE}?page=${value}` })

      expect(await screen.findByRole('link', { name: 'Row 1' })).toBeInTheDocument()
      expect(bodies[0]?.pageNumber).toBe(0)
    },
  )

  it('goes back to the first page on a new group or search; the group stays in the address, the text never does', async () => {
    const bodies = pagedBodies(120)
    const user = renderList({ route: `${CUSTOMERS_ROUTE}?page=2` })
    await screen.findByRole('link', { name: 'Row 51' })

    await user.click(screen.getByRole('button', { name: 'Customer group: Everyone' }))
    await user.click(await screen.findByRole('option', { name: 'Studenti' }))
    await waitFor(() => {
      expect(bodies.at(-1)).toEqual({ groupId: studenti.id, pageSize: 50, pageNumber: 0 })
    })
    expect(address()).toHaveTextContent(`?group=${studenti.id}`)

    await user.click(await screen.findByRole('button', { name: 'Page 2' }))
    await screen.findByRole('link', { name: 'Row 51' })
    await user.type(screen.getByRole('textbox', { name: 'Search customers' }), 'nová')
    await waitFor(() => {
      expect(bodies.at(-1)).toEqual({ q: 'nová', groupId: studenti.id, pageSize: 50, pageNumber: 0 })
    })
    expect(address().textContent).toBe(`?group=${studenti.id}`)
    expect(address().textContent).not.toContain('nov')
    expect(screen.getByRole('status', { name: 'History state' })).toHaveTextContent('{"query":"nová"}')
  })

  it('keeps the page while fewer than two characters are typed', async () => {
    const bodies = pagedBodies(120)
    const user = renderList({ route: `${CUSTOMERS_ROUTE}?page=2` })
    await screen.findByRole('link', { name: 'Row 51' })

    await user.type(screen.getByRole('textbox', { name: 'Search customers' }), 'n')
    await waitFor(() => {
      expect(screen.getByRole('status', { name: 'History state' })).toHaveTextContent('{"query":"n"}')
    })
    expect(address()).toHaveTextContent('?page=2')
    expect(bodies.at(-1)?.pageNumber).toBe(1)
  })

  it('Back returns to the earlier page with its search in the field', async () => {
    const bodies = pagedBodies(120)
    const user = renderList()
    await screen.findByRole('link', { name: 'Row 1' })
    const field = screen.getByRole('textbox', { name: 'Search customers' })
    await user.type(field, 'nová')
    await waitFor(() => {
      expect(bodies.at(-1)?.q).toBe('nová')
    })
    await user.click(await screen.findByRole('button', { name: 'Page 2' }))
    await waitFor(() => {
      expect(bodies.at(-1)).toEqual({ q: 'nová', pageSize: 50, pageNumber: 1 })
    })
    await user.clear(field)
    await waitFor(() => {
      expect(bodies.at(-1)).toEqual({ pageSize: 50, pageNumber: 0 })
    })
    expect(address().textContent).toBe('')

    await user.click(screen.getByRole('button', { name: 'Back' }))
    expect(field).toHaveValue('nová')
    await waitFor(() => {
      expect(bodies.at(-1)).toEqual({ q: 'nová', pageSize: 50, pageNumber: 0 })
    })
    expect(address().textContent).toBe('')
  })

  it('lands on the last page when the address asks past the end, not on an empty table', async () => {
    const bodies = pagedBodies(120)
    renderList({ route: `${CUSTOMERS_ROUTE}?page=40` })

    expect(await screen.findByRole('link', { name: 'Row 101' })).toBeInTheDocument()
    expect(address()).toHaveTextContent('?page=3')
    expect(bodies.map((body) => body.pageNumber)).toEqual([39, 2])
    expect(screen.getByText('101–120 of 120')).toBeInTheDocument()
    expect(screen.queryByText('No customers yet')).not.toBeInTheDocument()
  })

  it('lands on the first page with the empty state when nothing is left at all', async () => {
    pagedBodies(0)
    renderList({ route: `${CUSTOMERS_ROUTE}?page=4` })

    expect(await screen.findByText('No customers yet')).toBeInTheDocument()
    expect(address().textContent).toBe('')
  })

  it('keeps the previous page on screen, marked busy, until the next one is in', async () => {
    let release: () => void = () => undefined
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    server.use(
      listHandler(async (body) => {
        if (body.pageNumber === 1) await held
        return pagedList(120)(body)
      }),
      duplicatesHandler(() => pairs(0)),
    )
    const user = renderList()
    await screen.findByRole('link', { name: 'Row 1' })

    await user.click(screen.getByRole('button', { name: 'Page 2' }))
    expect(screen.getByRole('link', { name: 'Row 1' })).toBeInTheDocument()
    expect(screen.getByRole('table')).toHaveAttribute('aria-busy', 'true')
    expect(screen.getByRole('button', { name: 'Page 2' })).toHaveAttribute('aria-current', 'page')

    act(() => {
      release()
    })
    expect(await screen.findByRole('link', { name: 'Row 51' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Row 1' })).not.toBeInTheDocument()
  })

  it('shows no pager for one page', async () => {
    pagedBodies(3)
    renderList()
    await screen.findByRole('link', { name: 'Row 1' })
    expect(screen.queryByRole('navigation', { name: 'Pages' })).not.toBeInTheDocument()
  })
})

describe('CustomersListView', () => {
  freezeDate('2026-10-30T10:00:00.000Z')
  beforeEach(() => {
    mockViewport('desktop')
  })

  it('lists the seeded customers with the centre total, badges, last visit and bookings; a row opens the card', async () => {
    server.use(
      listHandler(),
      duplicatesHandler(() => pairs(0)),
    )
    const user = renderList()

    const rows = within(await table()).getAllByRole('row')
    expect(rows).toHaveLength(listRows.length + 1)
    expect(screen.getByText('4,812 customers')).toBeInTheDocument()
    const eva = rows[1]
    if (!eva) throw new Error('no Eva row')
    expect(within(eva).getByRole('link', { name: 'Eva Svobodová' })).toBeInTheDocument()
    expect(within(eva).getByText('+420 605 987 654')).toBeInTheDocument()
    expect(within(eva).getByText('Booking only with a deposit')).toBeInTheDocument()
    expect(within(eva).getByText(/^Owes/)).toBeInTheDocument()
    expect(within(eva).getByText(/^Studenti until/)).toBeInTheDocument()
    expect(within(eva).getByText('Today')).toBeInTheDocument()
    expect(within(eva).getByText('9')).toBeInTheDocument()
    expect(screen.getByText('Yesterday')).toBeInTheDocument()
    expect(
      screen.getByText('Every time a customer card is opened, it is written to the audit log.'),
    ).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Possible duplicates' })).not.toBeInTheDocument()

    await user.click(within(eva).getByRole('link', { name: 'Eva Svobodová' }))
    expect(await screen.findByText(`Card ${evaRow.id}`)).toBeInTheDocument()
  })

  it("shows an imported customer's last visit with no booking here", async () => {
    const imported = row('302', {
      firstName: 'Iva',
      lastName: 'Importovaná',
      lastVisitDate: '2026-10-20',
      bookingCount: 0,
    })
    server.use(
      listHandler(() => page([imported])),
      duplicatesHandler(() => pairs(0)),
    )
    renderList()
    const cells = within(within(await table()).getByRole('row', { name: /Iva Importovaná/u })).getAllByRole('cell')
    const column = within(await table())
      .getAllByRole('columnheader')
      .findIndex((header) => header.textContent === 'Last visit')
    expect(cells[column]).toHaveTextContent('20/10')
  })

  it('has the "Credit" column with each balance (G-KC6)', async () => {
    server.use(
      listHandler(() => page([filip])),
      duplicatesHandler(() => pairs(0)),
    )
    renderList()
    const rows = within(await table())

    expect(rows.getByRole('columnheader', { name: 'Credit' })).toBeInTheDocument()
    expect(rows.getByRole('row', { name: /Filip Novotný/u })).toHaveTextContent(/CZK.240/u)
  })

  it('filters by a group from the dropdown and offers to clear it when no one matches', async () => {
    const bodies: CustomerListQueryDto[] = []
    server.use(
      listHandler(
        (body) => (body.groupId ? page(body.q ? [] : [evaRow, janaRow]) : page(listRows)),
        (body) => bodies.push(body),
      ),
      duplicatesHandler(() => pairs(0)),
    )
    const user = renderList()
    await table()

    await user.click(screen.getByRole('button', { name: 'Customer group: Everyone' }))
    await user.click(await screen.findByRole('option', { name: 'Studenti' }))
    await waitFor(() => {
      expect(within(screen.getByRole('table')).getAllByRole('row')).toHaveLength(3)
    })
    expect(bodies.at(-1)).toMatchObject({ groupId: studenti.id, pageSize: 50, pageNumber: 0 })
    expect(screen.queryByRole('link', { name: 'Tomáš Černý' })).not.toBeInTheDocument()
    expect(screen.queryByRole('option', { name: 'Všichni' })).not.toBeInTheDocument()

    await user.type(screen.getByRole('textbox', { name: 'Search customers' }), 'dvořák')
    expect(await screen.findByText('No one in Studenti matches “dvořák”')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Clear the group filter' }))
    await waitFor(() => {
      expect(bodies.at(-1)).toEqual({ q: 'dvořák', pageSize: 50, pageNumber: 0 })
    })
  })

  it('carries the query from the search panel\'s "Full list" and counts the matches', async () => {
    const bodies: CustomerListQueryDto[] = []
    server.use(
      searchHandler(() => ({ total: 14, items: novaHits })),
      listHandler(
        (body) => page(body.q ? [janaRow] : listRows),
        (body) => bodies.push(body),
      ),
      duplicatesHandler(() => pairs(0)),
    )
    const user = renderList({ route: '/start' })

    await user.type(screen.getByRole('combobox', { name: 'Search customers' }), 'nová')
    await user.click(await screen.findByRole('button', { name: 'Full list' }))

    expect(await screen.findByRole('textbox', { name: 'Search customers' })).toHaveValue('nová')
    expect(await screen.findByText('1 customer for “nová”')).toBeInTheDocument()
    expect(bodies[0]).toMatchObject({ q: 'nová' })
  })

  it('offers a new customer on a search with no match, prefilled, and refreshes the list after creating', async () => {
    const bodies: CustomerListQueryDto[] = []
    const walkIns: Record<string, unknown>[] = []
    server.use(
      listHandler(
        (body) => page(body.q ? [] : listRows),
        (body) => bodies.push(body),
      ),
      duplicatesHandler(() => pairs(0)),
      walkInHandler((body) => walkIns.push(body)),
    )
    const user = renderList({ me: staffMe('reception') })
    await table()
    expect(screen.queryByRole('button', { name: 'New customer' })).not.toBeInTheDocument()

    await user.type(screen.getByRole('textbox', { name: 'Search customers' }), 'Martin Šťastný')
    await screen.findByText('No one found for “Martin Šťastný”')
    await user.click(screen.getByRole('button', { name: 'New customer' }))

    const dialog = await screen.findByRole('dialog', { name: 'New customer' })
    expect(within(dialog).getByText('Without an e-mail, no confirmation or reminder is sent.')).toBeInTheDocument()
    expect(within(dialog).getByRole('textbox', { name: 'First name' })).toHaveValue('Martin')
    expect(within(dialog).getByRole('textbox', { name: 'Last name' })).toHaveValue('Šťastný')
    await user.type(within(dialog).getByRole('textbox', { name: 'Phone' }), '+420 777 000 111')
    await user.click(within(dialog).getByRole('button', { name: 'Create customer' }))

    expect(await screen.findByText('Card c0000000-0000-4000-8000-000000000999')).toBeInTheDocument()
    expect(walkIns).toEqual([{ firstName: 'Martin', lastName: 'Šťastný', phone: '+420 777 000 111' }])
    const reads = bodies.filter((body) => body.q === undefined).length
    await user.click(screen.getByRole('link', { name: 'Back to the list' }))
    await table()
    await waitFor(() => {
      expect(bodies.filter((body) => body.q === undefined).length).toBe(reads + 1)
    })
  })

  it('offers no new customer to a support session (G-S3)', async () => {
    server.use(
      listHandler((body) => page(body.q ? [] : listRows)),
      duplicatesHandler(() => pairs(0)),
    )
    const user = renderList({ me: supportMe })
    await table()
    await user.type(screen.getByRole('textbox', { name: 'Search customers' }), 'xyz123')
    await screen.findByText('No one found for “xyz123”')
    expect(screen.queryByRole('button', { name: 'New customer' })).not.toBeInTheDocument()
  })

  it('offers only clearing the group when a group narrows the search to no one', async () => {
    server.use(
      listHandler((body) => page(body.q && body.groupId ? [] : listRows)),
      duplicatesHandler(() => pairs(0)),
    )
    const user = renderList()
    await table()
    await user.click(screen.getByRole('button', { name: 'Customer group: Everyone' }))
    await user.click(await screen.findByRole('option', { name: 'Studenti' }))
    await user.type(screen.getByRole('textbox', { name: 'Search customers' }), 'dvořák')
    await screen.findByText('No one in Studenti matches “dvořák”')
    expect(screen.getByRole('button', { name: 'Clear the group filter' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'New customer' })).not.toBeInTheDocument()
  })

  it('shows the duplicates banner to staff and not to a support session', async () => {
    server.use(
      listHandler(),
      duplicatesHandler(() => pairs(1)),
    )
    renderList({ me: staffMe('reception') })
    const banner = await screen.findByRole('region', { name: 'Possible duplicates' })
    expect(within(banner).getByText('We found 1 possible duplicate')).toBeInTheDocument()
    expect(
      within(banner).getByText('Tomáš Černý and Tomas Cerny have the same phone number +420 731 222 333'),
    ).toBeInTheDocument()
  })

  it('gives a support session the search and the rows only, under its own audit line (G-S3)', async () => {
    server.use(
      listHandler(),
      duplicatesHandler(() => pairs(1)),
    )
    renderList({ me: supportMe })
    await table()
    expect(screen.queryByRole('region', { name: 'Possible duplicates' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Customer group/ })).not.toBeInTheDocument()
    expect(screen.getByText('Every customer view is recorded.')).toBeInTheDocument()
    expect(screen.queryByText(/written to the audit log/)).not.toBeInTheDocument()
  })

  it('dismisses a pair with a toast and moves on to the next one', async () => {
    let left = 2
    const dismissed: string[][] = []
    server.use(
      listHandler(),
      duplicatesHandler(() => pairs(left)),
      dismissHandler((body) => {
        dismissed.push(body.profileIds)
        left -= 1
      }),
    )
    const user = renderList()
    const banner = await screen.findByRole('region', { name: 'Possible duplicates' })
    expect(within(banner).getByText('We found 2 possible duplicates')).toBeInTheDocument()

    await user.click(within(banner).getByRole('button', { name: 'Not a duplicate' }))
    expect(
      await screen.findByText('We will no longer suggest merging Tomáš Černý and Tomas Cerny.'),
    ).toBeInTheDocument()
    expect(await within(banner).findByText('We found 1 possible duplicate')).toBeInTheDocument()
    expect(dismissed).toEqual([[tomasDesk.id, tomasAccount.id]])
  })

  it('merges the pair from the banner: the account holder stays, the counts, then the toast', async () => {
    const merges: { survivorId: string; duplicateId: string }[] = []
    let left = 1
    server.use(
      listHandler(),
      duplicatesHandler(() => pairs(left)),
      previewHandler(() => preview(tomasAccount, tomasDesk, { moves: { bookings: 2, orders: 2, watches: 1 } })),
      mergeHandler((survivorId, body) => {
        merges.push({ survivorId, ...body })
        left = 0
      }),
    )
    const user = renderList()
    const banner = await screen.findByRole('region', { name: 'Possible duplicates' })
    await user.click(within(banner).getByRole('button', { name: 'Merge' }))

    const dialog = await screen.findByRole('dialog', { name: 'Merge profiles' })
    expect(await within(dialog).findByText('Moving to Tomas Cerny')).toBeInTheDocument()
    expect(within(dialog).getByText('Stays')).toBeInTheDocument()
    expect(within(dialog).getByText('Merges')).toBeInTheDocument()
    expect(within(dialog).getByRole('radio', { name: 'Tomas Cerny' })).toBeChecked()
    expect(within(dialog).getByRole('radio', { name: 'Tomas Cerny' })).toBeDisabled()
    expect(
      within(dialog).getByText(
        'The profile with an account always stays, so the customer can still sign in to their bookings.',
      ),
    ).toBeInTheDocument()
    const bookings = within(dialog).getByText('Bookings').closest('div')
    expect(bookings).toHaveTextContent('2')
    expect(within(dialog).getByText('Staff notes').closest('div')).toHaveTextContent('0')
    expect(within(dialog).getByText(/^A merge cannot be undone/)).toBeInTheDocument()

    await user.click(within(dialog).getByRole('button', { name: 'Merge profiles' }))
    expect(await screen.findByText('Tomáš Černý is merged into Tomas Cerny.')).toBeInTheDocument()
    expect(merges).toEqual([{ survivorId: tomasAccount.id, duplicateId: tomasDesk.id }])
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })
    await waitFor(() => {
      expect(screen.queryByRole('region', { name: 'Possible duplicates' })).not.toBeInTheDocument()
    })
  })

  it('keeps the dialog open with the error toast when the api refuses the merge', async () => {
    server.use(
      listHandler(),
      duplicatesHandler(() => pairs(1)),
      previewHandler(() => preview(tomasAccount, tomasDesk)),
      mergeFailsHandler(409, 'MERGE_BOTH_SIGNED_IN'),
    )
    const user = renderList()
    await user.click(
      within(await screen.findByRole('region', { name: 'Possible duplicates' })).getByRole('button', { name: 'Merge' }),
    )
    const dialog = await screen.findByRole('dialog', { name: 'Merge profiles' })
    await within(dialog).findByText('Moving to Tomas Cerny')
    await user.click(within(dialog).getByRole('button', { name: 'Merge profiles' }))

    expect(
      await screen.findByText('Both profiles have their own account, so they cannot be merged.'),
    ).toBeInTheDocument()
    expect(screen.getByRole('dialog', { name: 'Merge profiles' })).toBeInTheDocument()
  })
})
