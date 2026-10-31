import { getI18n } from 'react-i18next'
import { act, screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { AuditAction } from 'src/api/model'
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

import { csvRowCount } from './auditLog.format'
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

    const support = await rowOf('Podpora BookTheSport')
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

  it('restarts from the first page with the new count when a filter changes after "Load more"', async () => {
    const answer = (params: URLSearchParams): AuditAnswer => {
      if (params.get('category') === 'money') return { rows: [waiverRow], total: 1 }
      return params.get('pageNumber') === '1'
        ? { rows: [roleRow, priceRow], total: 70 }
        : { rows: [priceRow], total: 70 }
    }
    const { user, requests } = renderView(answer)

    await screen.findByText('1 of 70 records')
    await user.click(screen.getByRole('button', { name: 'Load more' }))

    expect(await screen.findByText('Staff member change')).toBeInTheDocument()
    expect(screen.getByText('2 of 70 records')).toBeInTheDocument()
    expect(screen.getAllByText('Price list change')).toHaveLength(1)

    await user.click(screen.getByRole('button', { name: 'Money' }))

    expect(await screen.findByText('1 of 1 record')).toBeInTheDocument()
    expect(requests.at(-1)?.get('pageNumber')).toBe('0')
    expect(screen.queryByText('Staff member change')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument()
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
