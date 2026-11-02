import { http, HttpResponse } from 'msw'
import { act, screen, waitFor } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { freezeDate } from 'src/test/clock'
import { stenaCentre } from 'src/test/fixtures/centre-context'
import {
  enteredView,
  entriesHandlers,
  ENTRY_QR,
  entryRow,
  entryView,
  noEntries,
  OTHER_ENTRY_QR,
  seenEntries,
  undoneView,
} from 'src/test/mocks/entries.mock'
import { meHandler, staffMe } from 'src/test/mocks/me.mock'
import { qrScanner } from 'src/test/qrScanner.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'
import { mockViewport } from 'src/test/viewport'

import { CheckInPage } from '../CheckInPage'
import { EntryDeskView } from './EntryDeskView'

type Scenario = NonNullable<Parameters<typeof entriesHandlers>[1]>

vi.mock('qr-scanner', async () => {
  const { QrScannerFake } = await import('src/test/qrScanner.mock')
  return { default: QrScannerFake }
})

const REPEAT_MS = 3100
const INTERNAL = { status: 500, code: 'INTERNAL' } as const

const scan = async (code = ENTRY_QR) => {
  await waitFor(() => {
    expect(qrScanner.instances.length).toBeGreaterThan(0)
  })
  await act(async () => {
    qrScanner.current.decode(code)
    await Promise.resolve()
  })
}

const later = (ms: number) => {
  vi.setSystemTime(new Date(Date.now() + ms))
}

const open = (scenario: Scenario = {}) => {
  const seen = seenEntries()
  server.use(
    meHandler(() => staffMe('reception')),
    ...entriesHandlers(seen, { today: () => noEntries, ...scenario }),
  )
  renderWithProviders(<EntryDeskView />, { route: '/check-in', centre: stenaCentre })
  return { seen, user: userEvent.setup() }
}

describe('the entry desk', () => {
  freezeDate('2026-11-02T14:00:00.000Z')

  beforeEach(() => {
    Element.prototype.scrollIntoView = vi.fn()
    Object.defineProperty(window, 'isSecureContext', { configurable: true, value: true })
    qrScanner.reset()
    mockViewport('desktop', { reducedMotion: true })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  describe('the route', () => {
    const route = (reservations: boolean) => {
      const asked: string[] = []
      server.use(
        meHandler(() => staffMe('reception')),
        http.get('http://localhost/api/reception/entries', () => {
          asked.push('entries')
          return HttpResponse.json(noEntries)
        }),
        http.get('http://localhost/api/reception/check-ins/arrivals', () => {
          asked.push('arrivals')
          return HttpResponse.json({ mode: 'when_needed', items: [] })
        }),
        http.get('http://localhost/api/reception/check-ins/unresolved-cards', () => {
          asked.push('cards')
          return HttpResponse.json({ items: [] })
        }),
      )
      renderWithProviders(<CheckInPage />, {
        route: '/check-in',
        centre: { ...stenaCentre, modules: { ...stenaCentre.modules, reservations } },
      })
      return asked
    }

    it('with Rezervace off: the desk, and no bookings asked for', async () => {
      const asked = route(false)

      expect(await screen.findByText('No one yet today.')).toBeInTheDocument()
      expect(asked).toEqual(['entries'])
    })

    it('with Rezervace on: the check-in screen, and no entries asked for', async () => {
      const asked = route(true)

      expect(await screen.findByText('Scan a code or choose a booking')).toBeInTheDocument()
      await waitFor(() => {
        expect(asked).toContain('arrivals')
      })
      expect(asked).not.toContain('entries')
    })
  })

  it('a code from the camera goes in the body, never in a URL', async () => {
    const { seen } = open({ arrive: () => enteredView() })
    await scan()

    await screen.findByText('6 of 10 left')
    expect(seen.arrives[0]?.qr).toBe(ENTRY_QR)
    expect(seen.urls.join()).not.toContain(ENTRY_QR)
    expect(window.location.href).not.toContain(ENTRY_QR)
  })

  it('a code from a scanner at the desk does the same', async () => {
    const { seen, user } = open({ arrive: () => enteredView() })
    await screen.findByText('Scan a code or pick a customer')

    await user.keyboard(`${ENTRY_QR}{Enter}`)

    await screen.findByText('6 of 10 left')
    expect(seen.arrives).toHaveLength(1)
    expect(seen.arrives[0]?.qr).toBe(ENTRY_QR)
  })

  it('a code not of this centre is "unknown", and one of the wrong shape never leaves the page', async () => {
    const { seen } = open({ arrive: () => ({ status: 404, code: 'NOT_FOUND' }) })
    await scan()

    expect(await screen.findByText("This code doesn't belong to a customer of this centre")).toBeInTheDocument()
    expect(seen.arrives).toHaveLength(1)

    await scan('not-a-code')
    expect(await screen.findByText("This code doesn't belong to a customer of this centre")).toBeInTheDocument()
    expect(seen.arrives).toHaveLength(1)
  })

  it('a code read twice inside the repeat window is one read; later it asks again and writes nothing', async () => {
    const { seen } = open({
      arrive: () =>
        seen.arrives.length === 1
          ? enteredView()
          : entryView({ outcome: 'already_today', lastEntryAt: '2026-11-02T14:00:00.000Z' }),
    })
    await scan()
    await screen.findByText('6 of 10 left')
    await scan()
    expect(seen.arrives).toHaveLength(1)

    later(REPEAT_MS)
    await scan()

    expect(await screen.findByText('Already has an entry today at 15:00.')).toBeInTheDocument()
    expect(seen.arrives).toHaveLength(2)
    expect(seen.takes).toEqual([])
  })

  it('a failed re-read of the code on screen leaves the panel as it was', async () => {
    const { seen } = open({ arrive: () => (seen.arrives.length === 1 ? enteredView() : INTERNAL) })
    await scan()
    await screen.findByText('6 of 10 left')

    later(REPEAT_MS)
    await scan()

    await waitFor(() => {
      expect(seen.arrives).toHaveLength(2)
    })
    expect(await screen.findByText('6 of 10 left')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Return entry' })).toBeInTheDocument()
  })

  it('a code still in front of the camera after an undo only asks: the entry is not taken straight back', async () => {
    const { seen, user } = open({ arrive: () => (seen.arrives.length === 1 ? enteredView() : entryView()) })
    await scan()
    await user.click(await screen.findByRole('button', { name: 'Return entry' }))
    await screen.findByText('Entry returned.')

    later(REPEAT_MS)
    await scan()

    await screen.findByRole('button', { name: 'Take entry' })
    expect(seen.arrives.at(-1)?.qr).toBeUndefined()
    expect(seen.arrives.at(-1)?.customerProfileId).toBeDefined()
    expect(screen.getAllByText('Code read').length).toBeGreaterThan(0)
  })

  it('a slow answer never replaces a newer scan on the panel, though what it wrote still refreshes the list', async () => {
    let release: () => void = () => undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const seen = seenEntries()
    server.use(
      meHandler(() => staffMe('reception')),
      http.post('http://localhost/api/reception/entries/arrive', async ({ request }) => {
        const { qr } = (await request.json()) as { qr: string }
        if (qr === ENTRY_QR) {
          await gate
          return HttpResponse.json(enteredView())
        }
        return HttpResponse.json(entryView({ firstName: 'Hana', lastName: 'Nová' }))
      }),
      ...entriesHandlers(seen),
    )
    renderWithProviders(<EntryDeskView />, { route: '/check-in', centre: stenaCentre })
    await scan()
    await scan(OTHER_ENTRY_QR)
    await screen.findByText('Hana Nová')
    const before = seen.todays

    release()

    await waitFor(() => {
      expect(seen.todays).toBeGreaterThan(before)
    })
    expect(screen.getByText('Hana Nová')).toBeInTheDocument()
    expect(screen.queryByText('Jana Nováková')).not.toBeInTheDocument()
  })

  describe('clientRequestId', () => {
    it('a scan tried again after a failed answer keeps its id; the next read has its own', async () => {
      let fails = 1
      const { seen } = open({
        arrive: () => {
          if (fails > 0) {
            fails -= 1
            return INTERNAL
          }
          return entryView()
        },
      })
      await scan()
      await waitFor(() => {
        expect(seen.arrives).toHaveLength(1)
      })
      await screen.findByText('Scan a code or pick a customer')

      later(REPEAT_MS)
      await scan()
      await screen.findByRole('button', { name: 'Take entry' })
      expect(seen.arrives[1]?.clientRequestId).toBe(seen.arrives[0]?.clientRequestId)

      await scan(OTHER_ENTRY_QR)
      await waitFor(() => {
        expect(seen.arrives).toHaveLength(3)
      })
      expect(seen.arrives[2]?.clientRequestId).not.toBe(seen.arrives[0]?.clientRequestId)
    })

    it('a take tried again after a failed answer keeps its id, and a take that got through frees it', async () => {
      let fails = 1
      const { seen, user } = open({
        arrive: () => entryView(),
        take: () => {
          if (fails > 0) {
            fails -= 1
            return INTERNAL
          }
          return enteredView()
        },
      })
      await scan()
      await user.click(await screen.findByRole('button', { name: 'Take entry' }))
      await waitFor(() => {
        expect(seen.takes).toHaveLength(1)
      })
      const again = await screen.findByRole('button', { name: 'Take entry' })
      await waitFor(() => {
        expect(again).toBeEnabled()
      })
      await user.click(again)

      await screen.findByText('6 of 10 left')
      expect(seen.takes[1]?.clientRequestId).toBe(seen.takes[0]?.clientRequestId)
      expect(seen.arrives[0]?.clientRequestId).not.toBe(seen.takes[0]?.clientRequestId)
    })

    it('a double tap is one take', async () => {
      const { seen, user } = open({ arrive: () => entryView() })
      await scan()

      const button = await screen.findByRole('button', { name: 'Take entry' })
      await user.dblClick(button)

      await screen.findByText('6 of 10 left')
      expect(seen.takes).toHaveLength(1)
    })
  })

  it('what could be taken has gone: the error, and it asks again by id', async () => {
    const { seen, user } = open({
      arrive: () => (seen.arrives.length === 1 ? entryView() : entryView({ outcome: 'nothing', options: [] })),
      take: () => ({ status: 409, code: 'PASS_NOT_APPLICABLE' }),
    })
    await scan()

    await user.click(await screen.findByRole('button', { name: 'Take entry' }))

    expect(await screen.findByRole('button', { name: 'Sell an entry' })).toBeInTheDocument()
    expect(seen.arrives.at(-1)?.customerProfileId).toBeDefined()
    expect(seen.arrives.at(-1)?.qr).toBeUndefined()
  })

  describe('a second entry today', () => {
    const LAST_ENTRY = '2026-11-02T13:30:00.000Z'
    const already = () => entryView({ outcome: 'already_today', lastEntryAt: LAST_ENTRY })
    const THE_TOAST = /Someone else changed this/u

    it('a take from "choose" does not say it knows of one', async () => {
      const { seen, user } = open({ arrive: () => entryView(), take: () => enteredView() })
      await scan()

      await user.click(await screen.findByRole('button', { name: 'Take entry' }))

      await screen.findByText('1 entry taken: 10 entries · Bouldering')
      expect(seen.takes).toHaveLength(1)
      expect(seen.takes[0]).not.toHaveProperty('allowSecond')
    })

    it('the press on "already today" says it does', async () => {
      const { seen, user } = open({ arrive: () => already(), take: () => enteredView() })
      await scan()

      await user.click(await screen.findByRole('button', { name: 'Take another entry' }))

      await screen.findByText('1 entry taken: 10 entries · Bouldering')
      expect(seen.takes).toHaveLength(1)
      expect(seen.takes[0]?.allowSecond).toBe(true)
    })

    it('a second desk with "choose" still open is asked instead: the panel answers, no toast, nothing drawn', async () => {
      const { seen, user } = open({
        arrive: () => (seen.arrives.length === 1 ? entryView() : already()),
        take: (body) =>
          body.allowSecond === true ? enteredView() : { status: 409, code: 'CONFLICT', details: [LAST_ENTRY] },
      })
      await scan()
      const taking = await screen.findByRole('button', { name: 'Take entry' })
      const todaysBefore = seen.todays

      await user.click(taking)

      const another = await screen.findByRole('button', { name: 'Take another entry' })
      expect(screen.getByText(/^Already has an entry today/u)).toBeInTheDocument()
      expect(screen.queryByText(THE_TOAST)).not.toBeInTheDocument()
      expect(seen.takes).toHaveLength(1)
      expect(seen.arrives.at(-1)?.qr).toBeUndefined()
      await waitFor(() => {
        expect(seen.todays).toBeGreaterThan(todaysBefore)
      })

      await user.click(another)

      await screen.findByText('1 entry taken: 10 entries · Bouldering')
      expect(seen.takes).toHaveLength(2)
      expect(seen.takes[1]?.allowSecond).toBe(true)
      expect(seen.takes[1]?.clientRequestId).not.toBe(seen.takes[0]?.clientRequestId)
    })

    it('a conflict that is not about today keeps its toast', async () => {
      const { seen, user } = open({
        arrive: () => entryView(),
        take: () => ({ status: 409, code: 'CONFLICT' }),
      })
      await scan()

      await user.click(await screen.findByRole('button', { name: 'Take entry' }))

      expect(await screen.findByText(THE_TOAST)).toBeInTheDocument()
      await waitFor(() => {
        expect(seen.arrives).toHaveLength(2)
      })
    })
  })

  it('an undo from a row not on the panel says so with a toast, and leaves the panel alone', async () => {
    const { seen, user } = open({
      undo: () => undoneView(),
      today: () => ({ date: '2026-11-02', entries: [entryRow()], total: 1 }),
    })

    await user.click(await screen.findByRole('button', { name: 'Return entry: Jana Nováková' }))

    expect(await screen.findByText('Entry returned.')).toBeInTheDocument()
    expect(seen.undos).toHaveLength(1)
    expect(screen.getByText('Scan a code or pick a customer')).toBeInTheDocument()
  })

  it('no credit is read at a centre with Kredit off when the sale opens', async () => {
    const asked: string[] = []
    server.use(
      http.get('http://localhost/api/customers/:id/credit', ({ request }) => {
        asked.push(request.url)
        return HttpResponse.json({})
      }),
    )
    const { user } = open({ arrive: () => entryView({ outcome: 'nothing', options: [] }) })
    await scan()

    await user.click(await screen.findByRole('button', { name: 'Sell an entry' }))

    await screen.findByRole('dialog', { name: 'Sell a product' })
    expect(asked).toEqual([])
  })

  it('holds the scanner while the sale is open', async () => {
    const { seen, user } = open({ arrive: () => entryView({ outcome: 'nothing', options: [] }) })
    await scan()

    await user.click(await screen.findByRole('button', { name: 'Sell an entry' }))
    await screen.findByRole('dialog', { name: 'Sell a product' })
    await act(async () => {
      qrScanner.current.decode(OTHER_ENTRY_QR)
      await Promise.resolve()
    })

    expect(seen.arrives).toHaveLength(1)
  })
})
