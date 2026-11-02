import { act, screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { stenaCentre } from 'src/test/fixtures/centre-context'
import { searchHandler } from 'src/test/mocks/customers.mock'
import {
  enteredView,
  entriesHandlers,
  ENTRY_ID,
  ENTRY_QR,
  entryRow,
  entryView,
  membershipOption,
  membershipRow,
  noEntries,
  OTHER_ENTRY_QR,
  passOption,
  PROFILE_ID,
  seenEntries,
  undoneView,
} from 'src/test/mocks/entries.mock'
import { holdingsHandlers, noHoldings, seenHoldings, shopMix8 } from 'src/test/mocks/holdings.mock'
import { meHandler, staffMe } from 'src/test/mocks/me.mock'
import { deskDue, previewOf, takePaymentHandlers } from 'src/test/mocks/takePayment.mock'
import { qrScanner } from 'src/test/qrScanner.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'
import { mockViewport } from 'src/test/viewport'

import { EntryDeskView } from './EntryDeskView'

type Scenario = NonNullable<Parameters<typeof entriesHandlers>[1]>

vi.mock('qr-scanner', async () => {
  const { QrScannerFake } = await import('src/test/qrScanner.mock')
  return { default: QrScannerFake }
})

const scan = async () => {
  await waitFor(() => {
    expect(qrScanner.instances.length).toBeGreaterThan(0)
  })
  await act(async () => {
    qrScanner.current.decode(ENTRY_QR)
    await Promise.resolve()
  })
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

const pickByName = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.type(screen.getByRole('combobox', { name: /customer/i }), 'nov')
  await user.click(await screen.findByRole('option', { name: /Jana Nováková/ }))
}

describe('the entry panel (G-CM9 to G-CM12)', () => {
  beforeEach(() => {
    Element.prototype.scrollIntoView = vi.fn()
    Object.defineProperty(window, 'isSecureContext', { configurable: true, value: true })
    qrScanner.reset()
    mockViewport('desktop', { reducedMotion: true })
    server.use(searchHandler())
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('starts empty, with the words of a desk that has no bookings', async () => {
    open()

    expect(await screen.findByText('Scan a code or pick a customer')).toBeInTheDocument()
    expect(screen.getByText("Point the camera at the customer's entry code")).toBeInTheDocument()
    expect(screen.getByPlaceholderText('No code: name or phone…')).toBeInTheDocument()
  })

  it('a scan with one thing to take: taken, the figure, the student note, and "Return entry" gives it back', async () => {
    const { seen, user } = open({
      arrive: () => enteredView({ notes: [{ kind: 'document_valid', groupName: 'Student', date: '2027-09-30' }] }),
    })
    await scan()

    expect(await screen.findByText('1 entry taken: 10 entries · Bouldering')).toBeInTheDocument()
    expect(screen.getByText('6 of 10 left')).toBeInTheDocument()
    expect(screen.getAllByText('Code read').length).toBeGreaterThan(0)
    expect(screen.getByText(/^Student: /)).toBeInTheDocument()

    const todays = seen.todays
    await user.click(screen.getByRole('button', { name: 'Return entry' }))

    expect(await screen.findByText('Entry returned.')).toBeInTheDocument()
    expect(screen.getByText('7 of 10 left')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Return entry' })).not.toBeInTheDocument()
    expect(seen.undos).toEqual([ENTRY_ID])
    expect(document.activeElement).not.toBe(document.body)
    await waitFor(() => {
      expect(seen.todays).toBeGreaterThan(todays)
    })
  })

  it('a membership: when it runs to, with no figure and without the word twice', async () => {
    open({
      arrive: () => enteredView({ entry: membershipRow(), options: [membershipOption()] }),
    })
    await scan()

    expect(await screen.findByText(/^Monthly membership is valid until /)).toBeInTheDocument()
    expect(screen.queryByText(/ left$/)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Return entry' })).toBeInTheDocument()
  })

  it('several things: the first preselected, nothing written until the press, and the pick is what is taken', async () => {
    const second = passOption({
      passId: 'p0000000-0000-4000-8000-000000000002',
      allowanceId: 'a0000000-0000-4000-8000-000000000002',
      name: '5 entries',
      activityName: 'Rope climbing',
      available: 5,
      granted: 5,
      validUntil: null,
    })
    const { seen, user } = open({
      arrive: () => entryView({ options: [membershipOption(), passOption({ available: 3 }), second] }),
    })
    await scan()

    await screen.findByRole('button', { name: 'Record entry' })
    const select = screen.getByRole('button', { name: /^Take from/ })
    expect(select).toHaveTextContent(/Monthly membership · until /)
    expect(seen.takes).toEqual([])

    await user.click(select)
    expect(await screen.findByRole('option', { name: /10 entries · Bouldering.*3 of 10 left · until / })).toBeVisible()
    await user.click(screen.getByRole('option', { name: /5 entries · Rope climbing.*5 of 5 left · no end date/ }))
    expect(screen.getByRole('button', { name: /^Take from/ })).toHaveTextContent('5 entries · Rope climbing · 5 left')

    await user.click(screen.getByRole('button', { name: 'Take entry' }))
    await screen.findByText('1 entry taken: 10 entries · Bouldering')
    expect(seen.takes).toHaveLength(1)
    expect(seen.takes[0]).toMatchObject({
      customerProfileId: PROFILE_ID,
      passId: second.passId,
      allowanceId: second.allowanceId,
      via: 'scan',
    })
  })

  it('a membership is recorded by its id alone', async () => {
    const { seen, user } = open({
      arrive: () => entryView({ options: [membershipOption(), passOption()] }),
      take: () => enteredView({ entry: membershipRow(), options: [membershipOption()] }),
    })
    await scan()

    await user.click(await screen.findByRole('button', { name: 'Record entry' }))

    await screen.findByText(/^Monthly membership is valid until /)
    expect(seen.takes[0]?.membershipId).toBe(membershipOption().membershipId)
    expect(seen.takes[0]?.passId).toBeUndefined()
  })

  it('a blocked customer: the notice, and a scan still asks', async () => {
    const { seen } = open({ arrive: () => entryView({ blocked: true }) })
    await scan()

    expect(await screen.findByRole('alert')).toHaveTextContent('This customer is blocked.')
    expect(screen.getByRole('button', { name: 'Take entry' })).toBeInTheDocument()
    expect(seen.takes).toEqual([])
  })

  it('an expired student note reads, and never stops the entry', async () => {
    open({
      arrive: () => entryView({ notes: [{ kind: 'document_expired', groupName: 'Student', date: '2026-09-30' }] }),
    })
    await scan()

    expect(await screen.findByText(/^Student: .*2026/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Take entry' })).toBeEnabled()
  })

  describe('already today', () => {
    const already = (extra = {}) =>
      entryView({ outcome: 'already_today', lastEntryAt: '2026-11-02T13:32:00.000Z', ...extra })

    it('says when, in the centre\'s zone, writes nothing, and "Close" clears', async () => {
      const { seen, user } = open({ arrive: () => already() })
      await scan()

      expect(await screen.findByText('Already has an entry today at 14:32.')).toBeInTheDocument()
      expect(seen.takes).toEqual([])
      await user.click(screen.getByRole('button', { name: 'Close' }))

      expect(await screen.findByText('Scan a code or pick a customer')).toBeInTheDocument()
      expect(seen.takes).toEqual([])
    })

    it('takes another only on the press', async () => {
      const { seen, user } = open({ arrive: () => already() })
      await scan()

      await user.click(await screen.findByRole('button', { name: 'Take another entry' }))

      await screen.findByText('1 entry taken: 10 entries · Bouldering')
      expect(seen.takes).toHaveLength(1)
    })

    it('with nothing left to take: no dropdown and no button, only "Close"', async () => {
      open({ arrive: () => already({ options: [] }) })
      await scan()

      expect(await screen.findByRole('button', { name: 'Close' })).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Take another entry' })).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: /^Take from/ })).not.toBeInTheDocument()
    })
  })

  describe('nothing to take', () => {
    const nothing = entryView({ outcome: 'nothing', options: [] })

    it('names the pass that ended', async () => {
      open({ arrive: () => ({ ...nothing, endedPassName: '10 entries', endedOn: '2026-10-15' }) })
      await scan()

      expect(await screen.findByText('Has no valid pass or membership.')).toBeInTheDocument()
      expect(screen.getByText(/^Pass 10 entries ended on /)).toBeInTheDocument()
    })

    const sale = async (afterSale: () => ReturnType<typeof entryView>) => {
      let sold = false
      const held = seenHoldings()
      server.use(
        ...holdingsHandlers({ seen: held, holdings: () => noHoldings, shop: () => [shopMix8] }),
        ...takePaymentHandlers({ due: () => deskDue([]), preview: (body) => previewOf(body, { change: null }) }),
      )
      const opened = open({
        arrive: () => (sold ? afterSale() : nothing),
      })
      await scan()
      await opened.user.click(await screen.findByRole('button', { name: 'Sell an entry' }))
      const dialog = within(await screen.findByRole('dialog', { name: 'Sell a product' }))
      expect(dialog.getByText('Jana Nováková')).toBeInTheDocument()
      await opened.user.click(await screen.findByRole('button', { name: /^Product/ }))
      await opened.user.click(await screen.findByRole('option', { name: /Mix 8/ }))
      const sell = await dialog.findByRole('button', { name: /^Sell for/ })
      await waitFor(() => {
        expect(sell).toBeEnabled()
      })
      sold = true
      await opened.user.click(sell)
      await waitFor(() => {
        expect(held.sales).toHaveLength(1)
      })
      return opened
    }

    it('sells for this person, asks by name, and takes the one thing sold', async () => {
      const { seen } = await sale(() => entryView())

      await waitFor(() => {
        expect(seen.takes).toHaveLength(1)
      })
      expect(seen.arrives.at(-1)).toMatchObject({ customerProfileId: PROFILE_ID })
      expect(seen.arrives.at(-1)?.qr).toBeUndefined()
      expect(seen.takes[0]).toMatchObject({ passId: passOption().passId, via: 'scan' })
      expect(
        await screen.findByText('1 entry taken: 10 entries · Bouldering', {}, { timeout: 3000 }),
      ).toBeInTheDocument()
    })

    it('with more than one thing after the sale it asks rather than takes', async () => {
      const { seen } = await sale(() => entryView({ options: [membershipOption(), passOption()] }))

      await waitFor(() => {
        expect(seen.arrives.length).toBeGreaterThan(1)
      })
      expect(seen.takes).toEqual([])
    })

    it('a blocked customer sold an entry still asks', async () => {
      const { seen } = await sale(() => entryView({ blocked: true }))

      await waitFor(() => {
        expect(seen.arrives.length).toBeGreaterThan(1)
      })
      expect(seen.takes).toEqual([])
    })
  })

  describe('a refused undo', () => {
    it('another day: the caption, and no button', async () => {
      const { user } = open({
        arrive: () => enteredView(),
        undo: () => ({ status: 409, code: 'ENTRY_NOT_UNDOABLE', details: ['day_over'] }),
      })
      await scan()

      await user.click(await screen.findByRole('button', { name: 'Return entry' }))

      expect(await screen.findByRole('alert')).toHaveTextContent(
        'An entry from another day can be corrected by an admin.',
      )
      expect(screen.queryByRole('button', { name: 'Return entry' })).not.toBeInTheDocument()
      expect(screen.getByText('6 of 10 left')).toBeInTheDocument()
    })

    it('already undone by another desk: returned, with no figure to trust', async () => {
      const { user } = open({
        arrive: () => enteredView(),
        undo: () => ({ status: 409, code: 'ENTRY_NOT_UNDOABLE', details: ['undone'] }),
      })
      await scan()

      await user.click(await screen.findByRole('button', { name: 'Return entry' }))

      expect(await screen.findByText('Entry returned.')).toBeInTheDocument()
      expect(screen.queryByText(/ left$/)).not.toBeInTheDocument()
      expect(screen.queryByText('An entry from another day can be corrected by an admin.')).not.toBeInTheDocument()
    })
  })

  it('a picked name asks by id, says "No code", and never writes without a press', async () => {
    const { seen, user } = open({ arrive: () => entryView() })

    await pickByName(user)

    expect(await screen.findByText('No code')).toBeInTheDocument()
    expect(seen.arrives).toHaveLength(1)
    expect(seen.arrives[0]?.customerProfileId).toBeDefined()
    expect(seen.arrives[0]?.qr).toBeUndefined()
    expect(seen.takes).toEqual([])

    await user.click(screen.getByRole('button', { name: 'Take entry' }))
    await screen.findByText('1 entry taken: 10 entries · Bouldering')
    expect(seen.takes[0]?.via).toBe('manual')
  })

  it('a row of the list that is on the panel moves the panel; undone once, undone everywhere', async () => {
    const row = entryRow()
    const { user } = open({
      arrive: () => enteredView(),
      undo: () => undoneView(),
      today: () => ({ date: '2026-11-02', entries: [row], total: 1 }),
    })
    await scan()
    await screen.findByText('6 of 10 left')

    await user.click(await screen.findByRole('button', { name: 'Return entry: Jana Nováková' }))

    expect(await screen.findByText('Entry returned.')).toBeInTheDocument()
    expect(screen.getByText('7 of 10 left')).toBeInTheDocument()
  })

  describe('on a phone', () => {
    beforeEach(() => {
      vi.restoreAllMocks()
      mockViewport('phone', { reducedMotion: true })
    })

    it('the sheet holds the panel and holds the scanner back, and closing it lets the scanner go', async () => {
      const { seen, user } = open({ arrive: () => entryView({ outcome: 'already_today', lastEntryAt: entryRow().at }) })
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      await scan()

      const sheet = within(await screen.findByRole('dialog', { name: 'Entries' }))
      expect(await sheet.findByText('Already has an entry today at 14:32.')).toBeInTheDocument()
      await act(async () => {
        qrScanner.current.decode(OTHER_ENTRY_QR)
        await Promise.resolve()
      })
      expect(seen.arrives).toHaveLength(1)

      await user.click(sheet.getByRole('button', { name: 'Close' }))
      await waitFor(() => {
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      })
    })
  })
})
