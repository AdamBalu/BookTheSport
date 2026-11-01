import { Route, Routes, useLocation } from 'react-router'
import { Dialog } from '@mui/material'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { CUSTOMER_ROUTE, CUSTOMERS_ROUTE } from 'src/app/routes'
import { freezeDate } from 'src/test/clock'
import {
  hit,
  janaHit,
  noHits,
  novaHits,
  searchFailsHandler,
  searchHandler,
  walkInFailsHandler,
  walkInHandler,
} from 'src/test/mocks/customers.mock'
import { meHandler, staffMe, supportMe } from 'src/test/mocks/me.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'
import { declarationsFor, mockViewport } from 'src/test/viewport'

import { CustomerSearchField } from './CustomerSearchField'

import type { MeDto } from 'src/api/model'

const Card = () => <p>Card {useLocation().pathname.split('/').pop()}</p>
const List = () => <p>List {String((useLocation().state as { query?: string } | null)?.query)}</p>

const renderSearch = (me: MeDto = staffMe('reception')) => {
  server.use(meHandler(() => me))
  const user = userEvent.setup()
  renderWithProviders(
    <Routes>
      <Route path="/" element={<CustomerSearchField />} />
      <Route path={CUSTOMER_ROUTE} element={<Card />} />
      <Route path={CUSTOMERS_ROUTE} element={<List />} />
    </Routes>,
  )
  const field = screen.getByRole('combobox', { name: 'Search customers' })
  return { user, field }
}

const option = (index: number) => {
  const row = screen.getAllByRole('option')[index]
  if (!row) throw new Error(`no option ${index.toString()}`)
  return row
}

beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn()
})

describe('CustomerSearchField', () => {
  freezeDate('2026-10-30T10:00:00.000Z')

  it('floats the results on the raised surface, like every other popup', async () => {
    server.use(searchHandler())
    const { user, field } = renderSearch()

    await user.type(field, 'nová')

    const css = declarationsFor(await screen.findByRole('listbox', { name: 'Search results' }))
    expect(css).toContain('background-color:var(--mui-palette-raised)')
    expect(css).toContain('box-shadow:var(--mui-palette-shadow-raised)')
  })

  it('caps the panel to the viewport and scrolls the hits inside it', async () => {
    server.use(searchHandler())
    const { user, field } = renderSearch()

    await user.type(field, 'nová')

    const css = declarationsFor(await screen.findByRole('listbox', { name: 'Search results' }))
    expect(css).toContain('max-height:max(240px, calc(var(--customer-search-viewport-height, 100dvh) - 160px))')
    const list = option(0).parentElement?.parentElement
    if (!list) throw new Error('no scroll area')
    expect(declarationsFor(list)).toContain('overflow-x:hidden')
  })

  it('follows the visible height, which is what an on-screen keyboard shrinks', () => {
    const viewport = Object.assign(new EventTarget(), { height: 844 })
    vi.stubGlobal('visualViewport', viewport)
    server.use(searchHandler())
    const { field } = renderSearch()
    const anchor = field.closest('[style]')
    expect(anchor).toHaveStyle({ '--customer-search-viewport-height': '844px' })

    viewport.height = 500
    act(() => {
      viewport.dispatchEvent(new Event('resize'))
    })

    expect(anchor).toHaveStyle({ '--customer-search-viewport-height': '500px' })
    vi.unstubAllGlobals()
  })

  describe('in a dialog', () => {
    const renderInDialog = () => {
      server.use(
        meHandler(() => staffMe('reception')),
        searchHandler(),
      )
      const user = userEvent.setup()
      renderWithProviders(
        <div role="dialog">
          <CustomerSearchField mode="pick" />
        </div>,
      )
      const scrolled = vi.fn<(options?: ScrollIntoViewOptions) => void>()
      Element.prototype.scrollIntoView = scrolled
      const toTop = () => scrolled.mock.calls.filter(([options]) => options?.block === 'start')
      return { user, field: screen.getByRole('combobox', { name: 'Search customers' }), scrolled, toTop }
    }

    it('brings the field to the top once when the panel opens on a phone', async () => {
      mockViewport('phone')
      const { user, field, scrolled, toTop } = renderInDialog()

      await user.type(field, 'nov')
      await screen.findByRole('listbox', { name: 'Search results' })
      expect(toTop()).toHaveLength(1)
      const context = scrolled.mock.contexts[scrolled.mock.calls.findIndex(([options]) => options?.block === 'start')]
      expect(context).toBe(field.closest('[role="dialog"] > div'))

      await user.type(field, 'á')
      expect(toTop()).toHaveLength(1)
    })

    it('leaves the dialog where it is on a desktop', async () => {
      mockViewport('desktop')
      const { user, field, toTop } = renderInDialog()

      await user.type(field, 'nová')
      await screen.findByRole('listbox', { name: 'Search results' })
      expect(toTop()).toHaveLength(0)
    })
  })

  describe('in a real dialog on a desktop', () => {
    const renderInModal = async () => {
      mockViewport('desktop')
      server.use(
        meHandler(() => staffMe('reception')),
        searchHandler(),
      )
      const onClose = vi.fn()
      const onPick = vi.fn()
      const user = userEvent.setup()
      renderWithProviders(
        <Dialog open onClose={onClose}>
          <h2>Dialog title</h2>
          <CustomerSearchField mode="pick" onPick={onPick} />
        </Dialog>,
      )
      const field = screen.getByRole('combobox', { name: 'Search customers' })
      await user.type(field, 'nová')
      const listbox = await screen.findByRole('listbox', { name: 'Search results' })
      await screen.findAllByRole('option')
      return { user, field, listbox, onClose, onPick }
    }

    it('floats the results outside the dialog, under a cap of their own', async () => {
      const { listbox } = await renderInModal()

      expect(screen.getByRole('dialog')).not.toContainElement(listbox)
      expect(declarationsFor(listbox)).toContain('max-height:var(--customer-search-panel-room)')
      expect(declarationsFor(listbox)).toContain('background-color:var(--mui-palette-raised)')
      expect(listbox.parentElement?.style.getPropertyValue('--customer-search-panel-room')).toMatch(/px$/)
    })

    it('keeps the focus in the field while the arrows move the highlight, and Enter picks that row', async () => {
      const { user, field, onPick, onClose } = await renderInModal()

      await user.keyboard('{ArrowDown}')

      expect(field).toHaveFocus()
      expect(option(1)).toHaveAttribute('aria-selected', 'true')
      expect(field).toHaveAttribute('aria-activedescendant', option(1).id)
      await user.keyboard('{Enter}')
      await waitFor(() => {
        expect(onPick).toHaveBeenCalledWith(novaHits[1])
      })
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
      expect(onClose).not.toHaveBeenCalled()
    })

    it('picks a row by pointer without closing the dialog', async () => {
      const { user, onPick, onClose } = await renderInModal()

      await user.click(option(2))

      expect(onPick).toHaveBeenCalledWith(novaHits[2])
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
      expect(onClose).not.toHaveBeenCalled()
    })

    it('closes the results on the first Esc and the dialog only on the second', async () => {
      const { user, field, onClose } = await renderInModal()

      await user.keyboard('{Escape}')
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
      expect(onClose).not.toHaveBeenCalled()
      expect(field).toHaveFocus()

      await user.keyboard('{Escape}')
      expect(onClose).toHaveBeenCalledTimes(1)
    })

    it('closes the results on a click elsewhere in the dialog', async () => {
      const { user, onClose } = await renderInModal()

      await user.click(screen.getByText('Dialog title'))

      expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
      expect(onClose).not.toHaveBeenCalled()
    })
  })

  it('does not scroll the page when the panel opens on a phone outside a dialog', async () => {
    mockViewport('phone')
    server.use(searchHandler())
    const { user, field } = renderSearch()
    const scrolled = vi.fn<(options?: ScrollIntoViewOptions) => void>()
    Element.prototype.scrollIntoView = scrolled

    await user.type(field, 'nová')
    await screen.findByRole('listbox', { name: 'Search results' })
    expect(scrolled.mock.calls.filter(([options]) => options?.block === 'start')).toHaveLength(0)
  })

  it('keeps the field focused when the list is pressed, so its scrollbar does not close the panel', async () => {
    server.use(searchHandler())
    const { user, field } = renderSearch()
    await user.type(field, 'nová')
    await screen.findByRole('listbox', { name: 'Search results' })

    const list = option(0).parentElement?.parentElement
    if (!list) throw new Error('no scroll area')
    expect(fireEvent.mouseDown(list)).toBe(false)
  })

  it('scrolls the active row into view with the arrows, and back to the first row on typing', async () => {
    server.use(searchHandler())
    const { user, field } = renderSearch()
    const scrolled = vi.fn()
    Element.prototype.scrollIntoView = scrolled
    await user.type(field, 'nová')
    await screen.findByRole('listbox', { name: 'Search results' })
    await waitFor(() => {
      expect(field).toHaveAttribute('aria-activedescendant')
    })
    await screen.findAllByRole('option')

    await user.keyboard('{ArrowDown}')
    await waitFor(() => {
      expect(option(1)).toHaveAttribute('aria-selected', 'true')
    })
    expect(scrolled.mock.contexts.at(-1)).toBe(option(1))

    await user.type(field, 'k')
    expect(scrolled.mock.contexts.at(-1)).toBe(option(0))
  })

  it('shows the ranked hits with the matched part, the contact line and the badges in priority', async () => {
    const queries: string[] = []
    server.use(searchHandler(undefined, (q) => queries.push(q)))
    const { user, field } = renderSearch()

    await user.type(field, '  nová ')

    const listbox = await screen.findByRole('listbox', { name: 'Search results' })
    expect(within(listbox).getAllByRole('option')).toHaveLength(novaHits.length + 1)
    const jana = option(0)
    expect(within(jana).getByText('Nová', { selector: 'mark' })).toBeInTheDocument()
    expect(within(jana).getByText('+420 604 123 456 · jana.novakova@email.cz')).toBeInTheDocument()
    expect(within(jana).getByText(/^Owes/)).toBeInTheDocument()
    expect(within(jana).getByText('Today 18:00 · Kurt 2')).toBeInTheDocument()
    expect(within(jana).getByText(/^Student until/)).toBeInTheDocument()
    expect(within(jana).queryByText('Členové')).not.toBeInTheDocument()
    expect(within(jana).getByLabelText('and 1 more')).toHaveTextContent('+1')
    expect(within(option(1)).getByText('Tomorrow 7:00 · Kurt 1')).toBeInTheDocument()
    expect(within(option(2)).getByText('+420 777 908 112 · no. 01482 · no account')).toBeInTheDocument()
    expect(within(option(3)).getByText('Bookings blocked')).toBeInTheDocument()
    expect(screen.getByText('4 customers')).toBeInTheDocument()
    expect(queries).toEqual(['nová'])
  })

  it('moves the highlight with the arrows and opens the card with Enter', async () => {
    server.use(searchHandler())
    const { user, field } = renderSearch()

    await user.type(field, 'nová')
    await screen.findByRole('listbox')
    expect(option(0)).toHaveAttribute('aria-selected', 'true')
    await user.keyboard('{ArrowDown}{ArrowDown}{ArrowUp}')
    expect(option(1)).toHaveAttribute('aria-selected', 'true')
    await user.keyboard('{Enter}')

    expect(await screen.findByText('Card c0000000-0000-4000-8000-000000000318')).toBeInTheDocument()
  })

  it('closes on Esc and keeps a query shorter than 2 characters closed', async () => {
    server.use(searchHandler())
    const { user, field } = renderSearch()

    await user.type(field, 'n')
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
    await user.type(field, 'o')
    await screen.findByRole('listbox')
    await user.keyboard('{Escape}')

    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
    expect(field).toHaveValue('no')
  })

  it('asks to refine beyond 8 hits and hands the query to the full list', async () => {
    const eight = Array.from({ length: 8 }, (_, index) => hit(String(400 + index), { lastName: 'Novák' }))
    server.use(searchHandler(() => ({ total: 14, items: eight })))
    const { user, field } = renderSearch()

    await user.type(field, 'novak')

    expect(await screen.findByText('Showing 8 of 14 · refine the search')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Full list' }))
    expect(await screen.findByText('List novak')).toBeInTheDocument()
  })

  it('says when no one matched and offers a new customer', async () => {
    server.use(searchHandler(noHits))
    const { user, field } = renderSearch()

    await user.type(field, 'xyz123')

    expect(await screen.findByText('No one found for “xyz123”')).toBeInTheDocument()
    expect(screen.getByRole('option', { name: /New customer/ })).toHaveAttribute('aria-selected', 'true')
  })

  it('offers platform support no new customer (G-S3)', async () => {
    server.use(searchHandler(noHits))
    const { user, field } = renderSearch(supportMe)

    await user.type(field, 'xyz123')

    expect(await screen.findByText('No one found for “xyz123”')).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: /New customer/ })).not.toBeInTheDocument()
  })

  it('shows a failed search with a retry', async () => {
    server.use(searchFailsHandler())
    const { user, field } = renderSearch()

    await user.type(field, 'nová')

    expect(await screen.findByText('The search failed')).toBeInTheDocument()
    server.use(searchHandler())
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('listbox')).toBeInTheDocument()
  })
})

describe('Enter before the results of the typed text are in', () => {
  freezeDate('2026-10-30T10:00:00.000Z')

  const eva = hit('203', { firstName: 'Eva', lastName: 'Svobodová', exact: true })
  const typeAtOnce = (field: HTMLElement, value: string) => {
    fireEvent.change(field, { target: { value } })
  }
  const heldBack = () => {
    let open: () => void = () => undefined
    const gate = new Promise<void>((resolve) => {
      open = resolve
    })
    return {
      gate,
      release: () => {
        open()
      },
    }
  }

  it("never opens a row of the previous query: it waits and opens the new query's first row", async () => {
    const queries: string[] = []
    const held = heldBack()
    server.use(
      searchHandler(
        async (q) => {
          if (q !== 'svobodova') return { total: novaHits.length, items: novaHits }
          await held.gate
          return { total: 1, items: [eva] }
        },
        (q) => queries.push(q),
      ),
    )
    const { user, field } = renderSearch()
    await user.type(field, 'nová')
    await screen.findByRole('listbox')

    typeAtOnce(field, 'svobodova')
    await user.keyboard('{Enter}')
    await waitFor(() => {
      expect(queries).toContain('svobodova')
    })
    expect(screen.queryByText(/^Card/)).not.toBeInTheDocument()
    expect(field).toHaveValue('svobodova')

    held.release()
    expect(await screen.findByText(`Card ${eva.id}`)).toBeInTheDocument()
  })

  it('opens a scanned code with its one exact match: the characters and Enter in one burst', async () => {
    server.use(searchHandler((q) => (q === 'QR-7F3A' ? { total: 1, items: [eva] } : noHits())))
    const { user, field } = renderSearch()
    await user.click(field)

    typeAtOnce(field, 'QR-7F3A')
    await user.keyboard('{Enter}')

    expect(await screen.findByText(`Card ${eva.id}`)).toBeInTheDocument()
  })

  it('forgets the Enter when typing goes on, or on Esc', async () => {
    const held = heldBack()
    server.use(
      searchHandler(async () => {
        await held.gate
        return { total: novaHits.length, items: novaHits }
      }),
    )
    const { user, field } = renderSearch()
    await user.click(field)

    typeAtOnce(field, 'no')
    await user.keyboard('{Enter}')
    typeAtOnce(field, 'nov')
    typeAtOnce(field, 'nová')
    await user.keyboard('{Enter}{Escape}')
    held.release()
    await user.keyboard('{ArrowDown}')

    expect(await screen.findByRole('listbox')).toBeInTheDocument()
    expect(screen.queryByText(/^Card/)).not.toBeInTheDocument()
    expect(option(0)).toHaveAttribute('aria-selected', 'true')
  })

  it('ignores the arrows on the previous rows, so the held Enter takes the first new row', async () => {
    const held = heldBack()
    server.use(
      searchHandler(async (q) => {
        if (q !== 'svobodova') return { total: novaHits.length, items: novaHits }
        await held.gate
        return { total: 2, items: [eva, janaHit] }
      }),
    )
    const { user, field } = renderSearch()
    await user.type(field, 'nová')
    await screen.findByRole('listbox')

    typeAtOnce(field, 'svobodova')
    await user.keyboard('{ArrowDown}{Enter}')
    held.release()

    expect(await screen.findByText(`Card ${eva.id}`)).toBeInTheDocument()
  })

  it('drops the Enter when the search fails, with no new-customer dialog', async () => {
    server.use(searchFailsHandler())
    const { user, field } = renderSearch()
    await user.click(field)

    typeAtOnce(field, 'nová')
    await user.keyboard('{Enter}')

    expect(await screen.findByText('The search failed')).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('prefills the new customer from the typed text, not from the query on screen', async () => {
    const held = heldBack()
    server.use(
      searchHandler(async (q) => {
        if (q === 'Martin Šťastný') await held.gate
        return noHits()
      }),
    )
    const { user, field } = renderSearch()
    await user.type(field, 'xyz')
    await screen.findByText('No one found for “xyz”')

    typeAtOnce(field, 'Martin Šťastný')
    await user.keyboard('{Enter}')
    held.release()

    const dialog = await screen.findByRole('dialog', { name: 'New customer' })
    expect(within(dialog).getByRole('textbox', { name: 'First name' })).toHaveValue('Martin')
    expect(within(dialog).getByRole('textbox', { name: 'Last name' })).toHaveValue('Šťastný')
  })
})

describe('NewCustomerDialog from the search', () => {
  freezeDate('2026-10-30T10:00:00.000Z')

  const openDialog = async (query: string) => {
    const view = renderSearch()
    await view.user.type(view.field, query)
    await screen.findByText(`No one found for “${query}”`)
    await view.user.keyboard('{Enter}')
    return { ...view, dialog: await screen.findByRole('dialog', { name: 'New customer' }) }
  }

  it('prefills the names, validates and creates the desk profile, then opens its card', async () => {
    const bodies: Record<string, unknown>[] = []
    server.use(
      searchHandler(noHits),
      walkInHandler((body) => bodies.push(body)),
    )
    const { user, dialog } = await openDialog('Martin Šťastný')

    expect(within(dialog).getByRole('textbox', { name: 'First name' })).toHaveValue('Martin')
    expect(within(dialog).getByRole('textbox', { name: 'Last name' })).toHaveValue('Šťastný')
    await user.click(within(dialog).getByRole('button', { name: 'Create customer' }))
    expect(await within(dialog).findByText('This field is required.')).toBeInTheDocument()

    await user.type(within(dialog).getByRole('textbox', { name: 'Phone' }), '+420 777 000 111')
    await user.click(within(dialog).getByRole('button', { name: 'Create customer' }))

    expect(await screen.findByText('Card c0000000-0000-4000-8000-000000000999')).toBeInTheDocument()
    expect(screen.getByText('The customer has been created.')).toBeInTheDocument()
    expect(bodies).toEqual([{ firstName: 'Martin', lastName: 'Šťastný', phone: '+420 777 000 111' }])
  })

  it('prefills the phone from a phone query and points out the profile that has it', async () => {
    server.use(
      searchHandler((q) =>
        q.startsWith('+420') ? { total: 1, items: [{ ...janaHit, matchedBy: 'phone', exact: true }] } : noHits(),
      ),
    )
    const { user, dialog } = await openDialog('604 123 456')
    const phone = within(dialog).getByRole('textbox', { name: 'Phone' })
    expect(phone).toHaveValue('604 123 456')

    await user.clear(phone)
    await user.type(phone, '+420 604 123 456')
    expect(await within(dialog).findByText('This phone already belongs to Jana Nováková')).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Open card' }))
    expect(await screen.findByText('Card c0000000-0000-4000-8000-000000000317')).toBeInTheDocument()
  })

  it('prefills the e-mail from an e-mail query and leaves the names empty', async () => {
    server.use(searchHandler(noHits))
    const { dialog } = await openDialog('nikdo@example.com')

    expect(within(dialog).getByRole('textbox', { name: 'E-mail (optional)' })).toHaveValue('nikdo@example.com')
    expect(within(dialog).getByRole('textbox', { name: 'First name' })).toHaveValue('')
  })

  it('finds a customer just created with the very search that did not find them', async () => {
    let created = false
    server.use(
      meHandler(() => staffMe('reception')),
      searchHandler(() =>
        created ? { total: 1, items: [hit('999', { firstName: 'Martin', lastName: 'Šťastný' })] } : noHits(),
      ),
      walkInHandler(() => {
        created = true
      }),
    )
    const user = userEvent.setup()
    renderWithProviders(
      <>
        <CustomerSearchField />
        <Routes>
          <Route path="/" element={null} />
          <Route path={CUSTOMER_ROUTE} element={<Card />} />
        </Routes>
      </>,
    )
    const field = screen.getByRole('combobox', { name: 'Search customers' })
    await user.type(field, 'Martin Šťastný')
    await screen.findByText('No one found for “Martin Šťastný”')
    await user.keyboard('{Enter}')
    const dialog = await screen.findByRole('dialog', { name: 'New customer' })
    await user.type(within(dialog).getByRole('textbox', { name: 'Phone' }), '+420 777 000 111')
    await user.click(within(dialog).getByRole('button', { name: 'Create customer' }))
    await screen.findByText('Card c0000000-0000-4000-8000-000000000999')

    await user.click(field)

    expect(await screen.findByRole('option', { name: /Martin Šťastný/ })).toBeInTheDocument()
    expect(screen.queryByText('No one found for “Martin Šťastný”')).not.toBeInTheDocument()
  })

  it('puts EMAIL_TAKEN on the e-mail field and other failures in a toast', async () => {
    server.use(searchHandler(noHits), walkInFailsHandler(409, 'EMAIL_TAKEN'))
    const { user, dialog } = await openDialog('Martin Šťastný')
    await user.type(within(dialog).getByRole('textbox', { name: 'Phone' }), '+420 777 000 111')
    await user.type(within(dialog).getByRole('textbox', { name: 'E-mail (optional)' }), 'martin@email.cz')
    await user.click(within(dialog).getByRole('button', { name: 'Create customer' }))
    expect(
      await within(dialog).findByText('Another customer of this centre already has this e-mail.'),
    ).toBeInTheDocument()

    server.use(walkInFailsHandler(500, 'INTERNAL'))
    await user.click(within(dialog).getByRole('button', { name: 'Create customer' }))
    expect(await screen.findByText('Something went wrong.')).toBeInTheDocument()
  })
})
