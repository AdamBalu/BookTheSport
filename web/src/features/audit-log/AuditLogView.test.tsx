import { getI18n } from 'react-i18next'
import { type InitialEntry, Link, Route, Routes, useLocation, useNavigate } from 'react-router'
import { act, screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { AuditAction } from 'src/api/model'
import { ADMIN_AUDIT_LOG_ROUTE } from 'src/app/routes'
import cs from 'src/i18n/locales/cs/translation.json'
import en from 'src/i18n/locales/en/translation.json'
import { freezeDate } from 'src/test/clock'
import {
  AUDIT_NOW,
  auditActorsHandler,
  type AuditAnswer,
  auditExportHandler,
  auditLogHandler,
  drawnRows,
  priceRow,
  roleRow,
  settingsRow,
  waiverRow,
} from 'src/test/mocks/auditLog.mock'
import { hit, searchHandler } from 'src/test/mocks/customers.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'
import { mockViewport } from 'src/test/viewport'
import { csvRowCount } from 'src/utils/csvRowCount'

import { AuditLogView } from './AuditLogView'

import type { AuditLogRowDto } from 'src/api/model'

const everything = (): AuditAnswer => ({ rows: drawnRows })

const renderView = (answer: (params: URLSearchParams) => AuditAnswer = everything) => {
  const requests: URLSearchParams[] = []
  server.use(
    auditActorsHandler(),
    auditLogHandler(answer, (params) => requests.push(params)),
  )
  const user = userEvent.setup()
  renderWithProviders(<AuditLogView />)
  return { user, requests }
}

const rowOf = async (text: string) => {
  const cell = await screen.findAllByText(text)
  const tr = cell[0]?.closest('tr')
  if (!tr) throw new Error(`no row with ${text}`)
  return within(tr)
}

describe('AuditLogView', () => {
  freezeDate(AUDIT_NOW)
  beforeEach(() => {
    mockViewport('desktop')
    Element.prototype.scrollIntoView = vi.fn()
  })

  it('reads the rows as G-A1 draws them (cs)', async () => {
    await act(() => getI18n().changeLanguage('cs'))
    renderView()

    const price = await rowOf('Změna ceníku')
    expect(price.getByText('Cena: 300 Kč → 350 Kč · a další 3')).toBeInTheDocument()
    expect(price.getByRole('link', { name: 'Squash · Zima 2026/27' })).toBeInTheDocument()
    expect(price.getByText('30. 10. 19:03')).toBeInTheDocument()

    const move = await rowOf('Přesun rezervace')
    expect(move.getByText('Kurt 4 → Kurt 2, 18:00')).toBeInTheDocument()
    expect(move.getByRole('link', { name: 'Jana Nováková · rezervace' })).toBeInTheDocument()

    expect((await rowOf('Úprava zákazníka')).getByText('Změněno: telefon')).toBeInTheDocument()
    expect((await rowOf('Prominutí poplatku')).getByText('150 Kč')).toBeInTheDocument()
    expect((await rowOf('Změna člena personálu')).getByText('Role: Recepce → Správce centra')).toBeInTheDocument()

    const support = await rowOf('Podpora Book a Sport')
    expect(support.getByText('Zobrazení karty zákazníka')).toBeInTheDocument()
    expect(support.getByText('Přístup podpory')).toBeInTheDocument()

    const deleted = await rowOf('Smazání poznámky')
    expect(deleted.getByText('Smazaný záznam')).toBeInTheDocument()
    expect(deleted.queryByRole('link')).not.toBeInTheDocument()
    expect((await rowOf('Zrušení rezervace')).getByText('Smazaný účet')).toBeInTheDocument()
    expect((await rowOf('Anonymizace zákazníka')).getByText('Anonymizovaný profil')).toBeInTheDocument()

    expect(screen.getByText('10 z 10 záznamů')).toBeInTheDocument()
    expect(screen.getByText('Záznamy nelze upravit ani smazat')).toBeInTheDocument()
    await act(() => getI18n().changeLanguage('en'))
  })

  it('opens each object where design §10 says', async () => {
    renderView()

    const link = async (name: string) => (await screen.findByRole('link', { name })).getAttribute('href')
    expect(await link('Squash · Zima 2026/27')).toBe('/admin/price-lists')
    expect(await link('Lenka D.')).toBe('/admin/staff')
    expect(await link('Tomáš Dvořák')).toBe('/customers/c0000000-0000-4000-8000-000000000317')
    expect(await link('Ondřej Beneš · booking')).toBe('/calendar?booking=b0000000-0000-4000-8000-000000000001')
  })

  it('opens a booking on its day and activity, so the grid agrees with the panel', async () => {
    const slot: AuditLogRowDto = {
      ...waiverRow,
      object: {
        ...waiverRow.object,
        bookingSlot: { date: '2026-10-28', activityId: 'a1000000-0000-4000-8000-000000000002' },
      },
    }
    renderView(() => ({ rows: [slot] }))

    const href = (await screen.findByRole('link', { name: 'Ondřej Beneš · booking' })).getAttribute('href') ?? ''
    const params = new URL(href, 'http://localhost').searchParams
    expect(Object.fromEntries(params)).toEqual({
      booking: 'b0000000-0000-4000-8000-000000000001',
      date: '2026-10-28',
      activity: 'a1000000-0000-4000-8000-000000000002',
    })
  })

  it('names an invited person without an e-mail and opens the staff screen; a gone one stays deleted', async () => {
    await act(() => getI18n().changeLanguage('cs'))
    const invitation: AuditLogRowDto = {
      ...settingsRow,
      id: 'audit:8',
      action: 'StaffMember.changed',
      object: { type: 'staff', id: 'm1', label: null, deleted: false, customerId: null },
      changes: [{ field: 'invitationResent', kind: 'boolean', from: null, to: 'true' }],
    }
    const gone: AuditLogRowDto = {
      ...invitation,
      id: 'audit:9',
      object: { type: 'other', id: 'm2', label: null, deleted: true, customerId: null },
    }
    renderView(() => ({ rows: [invitation, gone] }))

    expect(await screen.findByRole('link', { name: 'Pozvaná osoba' })).toHaveAttribute('href', '/admin/staff')
    expect(screen.getByText('Smazaný záznam')).toBeInTheDocument()
    await act(() => getI18n().changeLanguage('en'))
  })

  it('reads a status in Czech, and keeps a value it does not know', async () => {
    await act(() => getI18n().changeLanguage('cs'))
    const status = (id: string, from: string, to: string): AuditLogRowDto => ({
      ...priceRow,
      id,
      changes: [{ field: 'status', kind: 'text', from, to }],
    })
    renderView(() => ({ rows: [status('audit:8', 'draft', 'published'), status('audit:9', 'published', 'newOne')] }))

    expect(await screen.findByText('Stav: Koncept → Zveřejněno')).toBeInTheDocument()
    expect(screen.getByText('Stav: Zveřejněno → newOne')).toBeInTheDocument()
    await act(() => getI18n().changeLanguage('en'))
  })

  describe("an import's steps", () => {
    const step = (id: string, to: string): AuditLogRowDto => ({
      ...priceRow,
      id,
      changes: [{ field: 'action', kind: 'text', from: null, to }],
    })
    const STEPS = [
      ['grant_check', 'Kontrola přístupu podpory', 'Support access check'],
      ['verify', 'Ověření zapsaných dat', 'Written data verified'],
      ['revert_started', 'Začátek vrácení zpět', 'Revert started'],
      ['revert', 'Vrácení zpět', 'Reverted'],
      ['golive', 'Spuštění centra', 'Centre opened'],
      ['commit:customers', 'Zápis dat', 'Data written'],
    ] as const

    it.each(STEPS)('labels %s in Czech and English, never raw', async (raw, cs, en) => {
      await act(() => getI18n().changeLanguage('cs'))
      renderView(() => ({ rows: [step('audit:20', raw)] }))

      expect(await screen.findByText(`Krok: ${cs}`)).toBeInTheDocument()
      await act(() => getI18n().changeLanguage('en'))
      expect(await screen.findByText(`Step: ${en}`)).toBeInTheDocument()
    })

    it('reads the status of the centre an import opened', async () => {
      await act(() => getI18n().changeLanguage('cs'))
      renderView(() => ({
        rows: [
          { ...priceRow, id: 'audit:21', changes: [{ field: 'status', kind: 'text', from: 'prelive', to: 'active' }] },
        ],
      }))

      expect(await screen.findByText('Stav: Před spuštěním → Aktivní')).toBeInTheDocument()
      await act(() => getI18n().changeLanguage('en'))
    })
  })

  it('reads a customer export as G-A1 draws it, with or without a group', async () => {
    await act(() => getI18n().changeLanguage('cs'))
    const customerExport = (id: string, group: string | null, rowCount: string): AuditLogRowDto => ({
      ...settingsRow,
      id,
      action: 'CustomerExport.created',
      object: { type: 'other', id: 'c', label: null, deleted: false, customerId: null },
      changes: [
        { field: 'format', kind: 'text', from: null, to: 'csv' },
        ...(group === null
          ? []
          : [
              { field: 'groupId', kind: 'text' as const, from: null, to: 'c0000000-0000-4000-8000-000000000317' },
              { field: 'group', kind: 'text' as const, from: null, to: group },
            ]),
        { field: 'rowCount', kind: 'text', from: null, to: rowCount },
      ],
    })
    renderView(() => ({ rows: [customerExport('audit:8', 'Studenti', '612'), customerExport('audit:9', null, '3')] }))

    expect(await screen.findByText('CSV · skupina Studenti · 612 řádků')).toBeInTheDocument()
    expect(screen.getByText('CSV · 3 řádky')).toBeInTheDocument()
    await act(() => getI18n().changeLanguage('en'))
  })

  it("leads a log file's row with its number of rows, not a date", async () => {
    await act(() => getI18n().changeLanguage('cs'))
    const file: AuditLogRowDto = {
      ...settingsRow,
      id: 'audit:8',
      action: 'AuditLogExport.created',
      object: { type: 'other', id: 'c', label: null, deleted: false, customerId: null },
      changes: [
        { field: 'to', kind: 'date', from: null, to: '2026-10-31' },
        { field: 'from', kind: 'date', from: null, to: '2026-10-02' },
        { field: 'rowCount', kind: 'text', from: null, to: '1' },
      ],
    }
    renderView(() => ({ rows: [file] }))

    expect(await screen.findByText('1 řádek · a další 2')).toBeInTheDocument()
    await act(() => getI18n().changeLanguage('en'))
  })

  it('names what the switch to live took back', async () => {
    const live: AuditLogRowDto = {
      ...settingsRow,
      id: 'audit:8',
      action: 'PaymentGatewayAccount.changed',
      changes: [
        { field: 'testMode', kind: 'boolean', from: 'true', to: 'false' },
        { field: 'testCreditVoidedMinor', kind: 'money', from: null, to: '75000' },
      ],
    }
    renderView(() => ({ rows: [live] }))

    expect(await screen.findByText(/^Test mode: yes → no · and 1 more$/)).toBeInTheDocument()
  })

  it('labels an unknown field by a humanised name, and never shows an id', async () => {
    const withId: AuditLogRowDto = {
      ...settingsRow,
      id: 'audit:7',
      action: 'AddOn.created',
      changes: [
        { field: 'activityId', kind: 'text', from: null, to: 'c0000000-0000-4000-8000-000000000317' },
        { field: 'someNewField', kind: 'boolean', from: 'false', to: 'true' },
      ],
    }
    renderView(() => ({ rows: [settingsRow, withId] }))

    expect(
      (await rowOf('Centre settings change')).getByText(/^Booking hold \(min\): 10 → 15 · and 1 more$/),
    ).toBeTruthy()
    expect((await rowOf('Add-on created')).getByText('Some new field: no → yes')).toBeInTheDocument()
    expect(screen.queryByText(/c0000000/)).not.toBeInTheDocument()
  })

  it('has a key for every action in both languages, so no action reads as a raw token', () => {
    const missing = (bundle: typeof cs | typeof en) =>
      Object.values(AuditAction).filter((action) => {
        const [subject = '', verb = ''] = action.split('.')
        const actions = bundle.auditLog.action as Record<string, Record<string, string> | undefined>
        return !actions[subject]?.[verb]
      })
    expect(missing(cs)).toEqual([])
    expect(missing(en)).toEqual([])
  })

  it('asks for the last 30 days of the centre by default and filters by category', async () => {
    const { user, requests } = renderView()

    await screen.findByText('Price list change')
    expect(requests[0]?.get('from')).toBe('2026-10-02')
    expect(requests[0]?.get('to')).toBe('2026-10-31')
    expect(requests[0]?.get('category')).toBeNull()
    expect(screen.queryByRole('button', { name: /Clear filters/ })).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Money' }))

    await waitFor(() => {
      expect(requests.at(-1)?.get('category')).toBe('money')
    })
    expect(screen.getByRole('button', { name: 'Money' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Clear filters (1)' })).toBeInTheDocument()
  })

  it('offers the staff with a search field on top, the deactivated too', async () => {
    const { user, requests } = renderView()
    await screen.findByText('Price list change')

    await user.click(await screen.findByRole('button', { name: /^Staff/ }))

    const list = await screen.findByRole('listbox', { name: 'Staff' })
    expect(
      within(list)
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual(['Everyone', 'Lenka D.', 'Martin S.', 'Jakub Bývalý · deactivated', 'Deleted account · deactivated'])
    await user.type(screen.getByRole('combobox', { name: /search/i }), 'jakub')
    expect(within(list).getAllByRole('option')).toHaveLength(1)
    await user.click(within(list).getByRole('option', { name: /Jakub/ }))

    await waitFor(() => {
      expect(requests.at(-1)?.get('actorAccountId')).toBe('a0000000-0000-4000-8000-000000000003')
    })
    expect(screen.getByRole('button', { name: 'Clear filters (1)' })).toBeInTheDocument()
  })

  it('narrows to a picked customer, who stays in the field until cleared', async () => {
    server.use(searchHandler(() => ({ total: 1, items: [hit('317', { firstName: 'Jana', lastName: 'Nováková' })] })))
    const { user, requests } = renderView()
    await screen.findByText('Price list change')

    await user.type(screen.getByPlaceholderText('Search for a customer'), 'nova')
    await user.click(await screen.findByRole('option', { name: /Nováková/ }))

    await waitFor(() => {
      expect(requests.at(-1)?.get('customerId')).toBe('c0000000-0000-4000-8000-000000000317')
    })
    expect(screen.getByRole('textbox', { name: 'Customer' })).toHaveValue('Jana Nováková')

    await user.click(screen.getByRole('button', { name: 'Customers' }))
    expect(screen.getByRole('button', { name: 'Clear filters (2)' })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Clear the customer' }))

    expect(screen.getByPlaceholderText('Search for a customer')).toBeInTheDocument()
  })

  it('marks a window over 92 days and keeps the last result; exactly 92 goes through', async () => {
    const { user, requests } = renderView()
    await screen.findByText('Price list change')
    const asked = requests.length

    const pickFrom = async (label: RegExp, day: string, months: number) => {
      await user.click(screen.getByRole('button', { name: /^From/ }))
      const dialog = await screen.findByRole('dialog', { name: 'From' })
      for (let month = 0; month < months; month += 1)
        await user.click(within(dialog).getByRole('button', { name: label }))
      await user.click(within(dialog).getByRole('gridcell', { name: day }))
      await waitFor(() => {
        expect(screen.queryByRole('dialog', { name: 'From' })).not.toBeInTheDocument()
      })
    }

    // 31. 7. to 31. 10. is 93 days, 1. 8. to 31. 10. is 92.
    await pickFrom(/previous month/i, '31 July', 3)

    expect(await screen.findByRole('alert')).toHaveTextContent('Choose a period of at most 92 days.')
    expect(screen.getByRole('button', { name: /^To/ })).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByText('Price list change')).toBeInTheDocument()
    expect(requests).toHaveLength(asked)

    await pickFrom(/next month/i, '1 August', 1)

    await waitFor(() => {
      expect(requests.at(-1)?.get('from')).toBe('2026-08-01')
    })
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  describe('pager (G-A1)', () => {
    const pager = () => screen.findByRole('navigation', { name: 'Pages' })

    it('shows the range and the page numbers, and asks for the page clicked', async () => {
      const answer = (params: URLSearchParams): AuditAnswer => ({
        rows: [params.get('pageNumber') === '1' ? roleRow : priceRow],
        total: 70,
      })
      const { user, requests } = renderView(answer)

      expect(await screen.findByText('1–50 of 70')).toBeInTheDocument()
      const nav = await pager()
      expect(within(nav).getByRole('button', { name: 'Previous page' })).toBeDisabled()
      expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument()

      await user.click(within(nav).getByRole('button', { name: 'Page 2' }))

      expect(await screen.findByText('Staff member change')).toBeInTheDocument()
      expect(screen.getByText('51–70 of 70')).toBeInTheDocument()
      expect(screen.queryByText('Price list change')).not.toBeInTheDocument()
      expect(within(nav).getByRole('button', { name: 'Next page' })).toBeDisabled()
      expect(requests.at(-1)?.get('pageNumber')).toBe('1')
      expect(requests.at(-1)?.get('pageSize')).toBe('50')
    })

    it('has no pager for a list of one page, only its count', async () => {
      renderView(() => ({ rows: [priceRow], total: 1 }))

      expect(await screen.findByText('1 of 1 record')).toBeInTheDocument()
      expect(screen.queryByRole('navigation', { name: 'Pages' })).not.toBeInTheDocument()
    })

    it('keeps the previous page on screen, marked busy, until the next one is in', async () => {
      let release: () => void = () => undefined
      const held = new Promise<void>((resolve) => {
        release = resolve
      })
      const answer = (params: URLSearchParams): AuditAnswer =>
        params.get('pageNumber') === '1' ? { rows: [roleRow], total: 70, held } : { rows: [priceRow], total: 70 }
      const { user } = renderView(answer)
      await user.click(within(await pager()).getByRole('button', { name: 'Next page' }))

      expect(await screen.findByText('51–70 of 70')).toBeInTheDocument()
      expect(screen.getByText('Price list change')).toBeInTheDocument()
      expect(screen.getByRole('table')).toHaveAttribute('aria-busy', 'true')

      release()

      expect(await screen.findByText('Staff member change')).toBeInTheDocument()
      expect(screen.queryByText('Price list change')).not.toBeInTheDocument()
      await waitFor(() => {
        expect(screen.getByRole('table')).toHaveAttribute('aria-busy', 'false')
      })
    })

    it('restarts from the first page with the new count when a filter changes, the old rows gone at once', async () => {
      let release: () => void = () => undefined
      const held = new Promise<void>((resolve) => {
        release = resolve
      })
      const answer = (params: URLSearchParams): AuditAnswer => {
        if (params.get('category') === 'money') return { rows: [waiverRow], total: 1, held }
        return { rows: [params.get('pageNumber') === '1' ? roleRow : priceRow], total: 70 }
      }
      const { user, requests } = renderView(answer)
      await user.click(within(await pager()).getByRole('button', { name: 'Page 2' }))
      await screen.findByText('Staff member change')

      await user.click(screen.getByRole('button', { name: 'Money' }))

      await waitFor(() => {
        expect(screen.queryByText('Staff member change')).not.toBeInTheDocument()
      })
      release()
      expect(await screen.findByText('1 of 1 record')).toBeInTheDocument()
      expect(requests.at(-1)?.get('pageNumber')).toBe('0')
      expect(screen.queryByRole('navigation', { name: 'Pages' })).not.toBeInTheDocument()
    })
  })

  it('ignores an answer held back for the old filter', async () => {
    let release: () => void = () => undefined
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    const answer = (params: URLSearchParams): AuditAnswer => {
      if (params.get('category') === 'money') return { rows: [waiverRow] }
      return params.get('category') === 'settings' ? { rows: [roleRow], held } : { rows: [priceRow] }
    }
    const { user } = renderView(answer)
    await screen.findByText('Price list change')

    await user.click(screen.getByRole('button', { name: 'Settings' }))
    await user.click(screen.getByRole('button', { name: 'Money' }))
    expect(await screen.findByText('Fee waived')).toBeInTheDocument()

    release()
    await new Promise((resolve) => setTimeout(resolve, 20))

    expect(screen.getByText('Fee waived')).toBeInTheDocument()
    expect(screen.queryByText('Staff member change')).not.toBeInTheDocument()
  })

  it('clears the filters of an empty result and asks once', async () => {
    const answer = (params: URLSearchParams): AuditAnswer =>
      params.get('category') === 'money' ? { rows: [] } : { rows: [priceRow] }
    const { user, requests } = renderView(answer)
    await screen.findByText('Price list change')

    await user.click(screen.getByRole('button', { name: 'Money' }))
    expect(await screen.findByText('No record matches the filters')).toBeInTheDocument()
    const asked = requests.length

    await user.click(screen.getByRole('button', { name: 'Clear filters' }))

    expect(await screen.findByText('Price list change')).toBeInTheDocument()
    expect(requests.length - asked).toBeLessThanOrEqual(1)
    expect(screen.queryByRole('button', { name: /Clear filters/ })).not.toBeInTheDocument()
  })

  it('shows the plain empty line when nothing is filtered', async () => {
    renderView(() => ({ rows: [] }))

    expect(await screen.findByText('There are no records in this period')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Clear filters/ })).not.toBeInTheDocument()
  })

  it('offers a retry after a failed load', async () => {
    let failed = true
    const { user } = renderView(() => ({ rows: [priceRow], failed }))

    expect(await screen.findByText('The records could not be loaded')).toBeInTheDocument()
    failed = false
    await user.click(screen.getByRole('button', { name: 'Try again' }))

    expect(await screen.findByText('Price list change')).toBeInTheDocument()
  })

  it('shows the shaped skeleton while a slow first page loads', async () => {
    const held = new Promise<void>(() => undefined)
    renderView(() => ({ rows: [], held }))

    expect(await screen.findByRole('status', {}, { timeout: 2000 })).toHaveTextContent('Loading records')
    expect(screen.getByRole('columnheader', { name: 'Action' })).toBeInTheDocument()
  })

  describe('coming back from a row', () => {
    const pagedAnswer = (params: URLSearchParams): AuditAnswer => {
      if (params.get('category') === 'money') return { rows: [waiverRow], total: 1 }
      const pageRows = [priceRow, roleRow, settingsRow]
      return {
        rows: pageRows.slice(Number(params.get('pageNumber')), Number(params.get('pageNumber')) + 1),
        total: 130,
      }
    }

    const Elsewhere = () => {
      const navigate = useNavigate()
      return (
        <button
          onClick={() => {
            void navigate(-1)
          }}
        >
          Go back
        </button>
      )
    }

    const Url = () => {
      const { pathname, search, hash } = useLocation()
      return <output aria-label="url">{`${pathname}${search}${hash}`}</output>
    }

    const renderInRoutes = (
      route: InitialEntry = ADMIN_AUDIT_LOG_ROUTE,
      answer: (params: URLSearchParams) => AuditAnswer = pagedAnswer,
    ) => {
      const requests: URLSearchParams[] = []
      server.use(
        auditActorsHandler(),
        auditLogHandler(answer, (params) => requests.push(params)),
        searchHandler(() => ({ total: 1, items: [hit('317', { firstName: 'Jana', lastName: 'Nováková' })] })),
      )
      const user = userEvent.setup()
      renderWithProviders(
        <>
          <Link to={ADMIN_AUDIT_LOG_ROUTE}>Nav to the log</Link>
          <Url />
          <Routes>
            <Route path={ADMIN_AUDIT_LOG_ROUTE} element={<AuditLogView />} />
            <Route path="*" element={<Elsewhere />} />
          </Routes>
        </>,
        { route },
      )
      return { user, requests }
    }

    const pickCustomer = async (user: ReturnType<typeof userEvent.setup>) => {
      await user.type(screen.getByPlaceholderText('Search for a customer'), 'nova')
      await user.click(await screen.findByRole('option', { name: /Nováková/ }))
      await screen.findByRole('textbox', { name: 'Customer' })
    }

    const place = (fields: Record<string, unknown>) => ({
      pathname: ADMIN_AUDIT_LOG_ROUTE,
      state: {
        visit: 'earlier',
        range: { from: '2026-10-02', to: '2026-10-31' },
        applied: { from: '2026-10-02', to: '2026-10-31' },
        category: null,
        actorAccountId: null,
        customer: null,
        pageNumber: 0,
        ...fields,
      },
    })

    const goToPage = async (user: ReturnType<typeof userEvent.setup>, page: number) => {
      const nav = await screen.findByRole('navigation', { name: 'Pages' })
      await user.click(within(nav).getByRole('button', { name: `Page ${String(page)}` }))
    }

    it('returns with Back to the filters and the page it left', async () => {
      const { user, requests } = renderInRoutes()
      await screen.findByText('1–50 of 130')
      await pickCustomer(user)
      await screen.findByText('1–50 of 130')
      await goToPage(user, 2)
      await screen.findByText('51–100 of 130')

      await user.click(await screen.findByRole('link', { name: 'Lenka D.' }))
      await user.click(await screen.findByRole('button', { name: 'Go back' }))

      expect(await screen.findByText('51–100 of 130')).toBeInTheDocument()
      expect(await screen.findByRole('link', { name: 'Lenka D.' })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Page 2' })).toHaveAttribute('aria-current', 'page')
      expect(screen.getByRole('textbox', { name: 'Customer' })).toHaveValue('Jana Nováková')
      expect(screen.getByRole('button', { name: 'Clear filters (1)' })).toBeInTheDocument()
      expect(requests.at(-1)?.get('customerId')).toBe('c0000000-0000-4000-8000-000000000317')
      expect(requests.at(-1)?.get('pageNumber')).toBe('1')
    })

    it('steps back through the pages with Back, the filter unchanged', async () => {
      const { user } = renderInRoutes(place({ category: 'settings' }))
      await screen.findByText('1–50 of 130')
      await goToPage(user, 3)
      await screen.findByText('101–130 of 130')

      await act(async () => {
        window.history.back()
        await new Promise((resolve) => setTimeout(resolve, 0))
      })

      expect(screen.getByRole('button', { name: 'Settings' })).toHaveAttribute('aria-pressed', 'true')
    })

    it('loads only the page it left when the cache no longer holds it', async () => {
      const { requests } = renderInRoutes(place({ pageNumber: 2, category: 'settings' }))

      expect(await screen.findByText('101–130 of 130')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Settings' })).toHaveAttribute('aria-pressed', 'true')
      expect(requests.map((params) => params.get('pageNumber'))).toEqual(['2'])
      expect(requests.every((params) => params.get('category') === 'settings')).toBe(true)
    })

    it('lands on the last page from a page past the end, with no entry left behind to return to', async () => {
      const { requests } = renderInRoutes(place({ pageNumber: 9, category: 'settings' }))

      expect(await screen.findByText('101–130 of 130')).toBeInTheDocument()
      expect(requests.map((params) => params.get('pageNumber'))).toEqual(['9', '2'])
      expect(screen.getByRole('button', { name: 'Page 3' })).toHaveAttribute('aria-current', 'page')
      expect(screen.getByRole('button', { name: 'Settings' })).toHaveAttribute('aria-pressed', 'true')
    })

    it('ignores a held answer of the restored list once a filter changes', async () => {
      let release: () => void = () => undefined
      const held = new Promise<void>((resolve) => {
        release = resolve
      })
      const answer = (params: URLSearchParams): AuditAnswer =>
        params.get('category') === 'money' ? { rows: [waiverRow] } : { rows: [roleRow], total: 130, held }
      const { user } = renderInRoutes(place({ pageNumber: 1, category: 'settings' }), answer)

      await user.click(await screen.findByRole('button', { name: 'Money' }))
      expect(await screen.findByText('Fee waived')).toBeInTheDocument()

      release()
      await new Promise((resolve) => setTimeout(resolve, 20))

      expect(screen.getByText('Fee waived')).toBeInTheDocument()
      expect(screen.queryByText('Staff member change')).not.toBeInTheDocument()
    })

    it('starts with the defaults on a fresh visit from the nav, and asks again', async () => {
      const { user, requests } = renderInRoutes()
      await screen.findByText('1–50 of 130')
      await goToPage(user, 2)
      await screen.findByText('51–100 of 130')
      await pickCustomer(user)
      await screen.findByText('1–50 of 130')
      await user.click(screen.getByRole('link', { name: 'Squash · Zima 2026/27' }))
      await screen.findByRole('button', { name: 'Go back' })
      requests.length = 0

      await user.click(screen.getByRole('link', { name: 'Nav to the log' }))

      expect(await screen.findByText('1–50 of 130')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Page 1' })).toHaveAttribute('aria-current', 'page')
      expect(screen.getByPlaceholderText('Search for a customer')).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: /Clear filters/ })).not.toBeInTheDocument()
      await waitFor(() => {
        expect(requests.at(-1)?.get('pageNumber')).toBe('0')
      })
      expect(requests.at(-1)?.get('customerId')).toBeNull()
    })

    it('starts with the defaults when the nav is clicked on the log itself', async () => {
      const { user } = renderInRoutes()
      await screen.findByText('1–50 of 130')
      await goToPage(user, 2)
      await screen.findByText('51–100 of 130')
      await user.click(screen.getByRole('button', { name: 'Settings' }))
      await screen.findByText('1–50 of 130')

      await user.click(screen.getByRole('link', { name: 'Nav to the log' }))

      expect(await screen.findByText('1–50 of 130')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'true')
      expect(screen.queryByRole('button', { name: /Clear filters/ })).not.toBeInTheDocument()
    })

    it('ignores a history entry it cannot read', async () => {
      const { requests } = renderInRoutes(place({ pageNumber: 'many', category: 'nonsense' }))

      expect(await screen.findByText('1–50 of 130')).toBeInTheDocument()
      expect(requests).toHaveLength(1)
      expect(requests[0]?.get('category')).toBeNull()
    })

    it('never puts the filters or the page in the URL', async () => {
      const { user, requests } = renderInRoutes()
      await screen.findByText('1–50 of 130')

      await pickCustomer(user)
      await waitFor(() => {
        expect(requests.at(-1)?.get('customerId')).toBe('c0000000-0000-4000-8000-000000000317')
      })
      await goToPage(user, 2)
      await screen.findByText('51–100 of 130')

      expect(requests.filter((params) => params.has('customerId')).map((params) => params.get('pageNumber'))).toEqual([
        '0',
        '1',
      ])
      expect(screen.getByRole('status', { name: 'url' })).toHaveTextContent(new RegExp(`^${ADMIN_AUDIT_LOG_ROUTE}$`))
    })

    it('puts the page back where it stood', async () => {
      const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined)
      const { user } = renderInRoutes('/elsewhere')
      await user.click(screen.getByRole('link', { name: 'Nav to the log' }))
      await screen.findByText('1–50 of 130')
      vi.spyOn(window, 'scrollY', 'get').mockReturnValue(640)

      await user.click(screen.getByRole('link', { name: 'Squash · Zima 2026/27' }))
      expect(scrollTo).not.toHaveBeenCalled()
      await user.click(await screen.findByRole('button', { name: 'Go back' }))

      await screen.findByText('1–50 of 130')
      expect(scrollTo).toHaveBeenCalledExactlyOnceWith(0, 640)
      vi.restoreAllMocks()
    })
  })

  describe('download', () => {
    const stubDownload = () => {
      const createObjectURL = vi.fn(() => 'blob:audit')
      vi.stubGlobal('URL', Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() }))
      const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined)
      return { click }
    }

    afterEach(() => {
      vi.unstubAllGlobals()
      vi.restoreAllMocks()
    })

    it('posts what the filters show and saves it under the api name', async () => {
      const { click } = stubDownload()
      let body: Record<string, unknown> | undefined
      const { user } = renderView()
      server.use(
        auditExportHandler('time;actor\r\n', (sent) => {
          body = sent
        }),
      )
      await screen.findByText('Price list change')
      await user.click(screen.getByRole('button', { name: 'Money' }))
      await user.click(screen.getByRole('button', { name: /^Download/ }))

      await waitFor(() => {
        expect(click).toHaveBeenCalled()
      })
      expect(body).toEqual({ from: '2026-10-02', to: '2026-10-31', category: 'money' })
      expect((click.mock.contexts[0] as HTMLAnchorElement).download).toBe('audit-log-2026-10-02-2026-10-31.csv')
      expect(screen.queryByText(/first 50,000/)).not.toBeInTheDocument()
    })

    it('says so plainly when the file reached the cap', async () => {
      stubDownload()
      const { user } = renderView()
      server.use(auditExportHandler(`header\r\n${'row\r\n'.repeat(50_000)}`))
      await screen.findByText('Price list change')

      await user.click(screen.getByRole('button', { name: /^Download/ }))

      expect(await screen.findByText('The file holds the first 50,000 records. Narrow the period.')).toBeInTheDocument()
    })

    it('shows the toast of a failed download', async () => {
      stubDownload()
      const { user } = renderView()
      server.use(auditExportHandler(null))
      await screen.findByText('Price list change')

      await user.click(screen.getByRole('button', { name: /^Download/ }))

      expect(await screen.findByText('The download failed. Please try again.')).toBeInTheDocument()
    })

    it('counts records, not line breaks inside a quoted cell', () => {
      expect(csvRowCount('﻿a;b\r\n1;"x\r\ny"\r\n2;z\r\n')).toBe(2)
      expect(csvRowCount('a;b\r\n')).toBe(0)
    })
  })

  describe('on a phone', () => {
    it('keeps the pager under the cards, the current page alone between the ends', async () => {
      vi.restoreAllMocks()
      mockViewport('phone')
      const answer = (params: URLSearchParams): AuditAnswer => ({
        rows: params.get('pageNumber') === '1' ? [roleRow] : [priceRow],
        total: 5_000,
      })
      const { user } = renderView(answer)
      const nav = await screen.findByRole('navigation', { name: 'Pages' })

      await user.click(within(nav).getByRole('button', { name: 'Next page' }))

      expect(await screen.findByText('51–100 of 5,000')).toBeInTheDocument()
      expect(within(nav).getAllByRole('button').length).toBeLessThanOrEqual(7)
      expect(within(nav).getByRole('button', { name: 'Page 100' })).toBeInTheDocument()
      expect(screen.queryByRole('table')).not.toBeInTheDocument()
    })

    it('reads each row as a card, the whole of it the link', async () => {
      vi.restoreAllMocks()
      mockViewport('phone')
      renderView()

      const link = await screen.findByRole('link', { name: /Price list change/ })
      expect(link).toHaveAttribute('href', '/admin/price-lists')
      expect(within(link).getByText('Martin S.')).toBeInTheDocument()
      expect(within(link).getByText('Price: CZK 300 → CZK 350 · and 3 more')).toBeInTheDocument()
      expect(screen.queryByRole('table')).not.toBeInTheDocument()
    })
  })
})
