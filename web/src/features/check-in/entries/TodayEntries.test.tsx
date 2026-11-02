import { delay, http, HttpResponse } from 'msw'
import { act, screen, waitFor } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { stenaCentre } from 'src/test/fixtures/centre-context'
import { entriesHandlers, ENTRY_ID, entryRow, membershipRow, noEntries, seenEntries } from 'src/test/mocks/entries.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'

import { TodayEntries } from './TodayEntries'

const SECOND = '20000000-0000-4000-8000-000000000002'

const open = (
  today: NonNullable<Parameters<typeof entriesHandlers>[1]>['today'] = () => noEntries,
  undoingId = null,
) => {
  const seen = seenEntries()
  const onUndo = vi.fn()
  server.use(...entriesHandlers(seen, { today }))
  renderWithProviders(<TodayEntries undoingId={undoingId} onUndo={onUndo} />, { centre: stenaCentre })
  return { seen, onUndo, user: userEvent.setup() }
}

describe("today's entries (G-CM13)", () => {
  it("the rows: time in the centre's zone, name, what it was taken from, the count in the heading only", async () => {
    const { onUndo, user } = open(() => ({
      date: '2026-11-02',
      entries: [
        entryRow(),
        membershipRow({ id: SECOND, firstName: 'Hana', lastName: 'Nová', at: '2026-11-02T13:21:00.000Z' }),
      ],
      total: 2,
    }))

    expect(await screen.findByRole('heading', { name: 'Today · 2' })).toBeInTheDocument()
    expect(screen.getByText('14:32')).toBeInTheDocument()
    expect(screen.getByText('10 entries · Bouldering · 6 left')).toBeInTheDocument()
    expect(screen.getByText('14:21')).toBeInTheDocument()
    expect(screen.getByText('Monthly membership')).toBeInTheDocument()
    expect(screen.queryByText(/and \d+ more/)).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Return entry: Hana Nová' }))
    expect(onUndo).toHaveBeenCalledWith(expect.objectContaining({ id: SECOND }))
    expect(onUndo).not.toHaveBeenCalledWith(expect.objectContaining({ id: ENTRY_ID }))
  })

  it('offers no undo on a row that cannot be undone', async () => {
    open(() => ({ date: '2026-11-02', entries: [entryRow({ undoable: false })], total: 1 }))

    await screen.findByText('Jana Nováková')
    expect(screen.queryByRole('button', { name: /^Return entry/ })).not.toBeInTheDocument()
  })

  it('empty', async () => {
    open()

    expect(await screen.findByText('No one yet today.')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Today · 0' })).toBeInTheDocument()
  })

  it('loading: the bare heading and a skeleton, no count', async () => {
    server.use(
      http.get('http://localhost/api/reception/entries', async () => {
        await delay('infinite')
        return HttpResponse.json(noEntries)
      }),
    )
    renderWithProviders(<TodayEntries undoingId={null} onUndo={vi.fn()} />, { centre: stenaCentre })

    expect(screen.getByRole('heading', { name: 'Today' })).toBeInTheDocument()
    expect(await screen.findByText('Loading…')).toBeInTheDocument()
  })

  it('failed: says so, and a retry reads it again', async () => {
    let fail = true
    const seen = seenEntries()
    server.use(
      ...entriesHandlers(seen, {
        today: () => (fail ? { status: 500, code: 'INTERNAL' } : noEntries),
      }),
    )
    const user = userEvent.setup()
    renderWithProviders(<TodayEntries undoingId={null} onUndo={vi.fn()} />, { centre: stenaCentre })

    expect(await screen.findByText("The list couldn't be loaded.")).toBeInTheDocument()
    fail = false
    await user.click(screen.getByRole('button', { name: 'Try again' }))

    expect(await screen.findByText('No one yet today.')).toBeInTheDocument()
  })

  it('a re-read that fails says so, with no old rows under it', async () => {
    let fail = false
    const seen = seenEntries()
    server.use(
      ...entriesHandlers(seen, {
        today: () =>
          fail ? { status: 500, code: 'INTERNAL' } : { date: '2026-11-02', entries: [entryRow()], total: 1 },
      }),
    )
    const { queryClient } = renderWithProviders(<TodayEntries undoingId={null} onUndo={vi.fn()} />, {
      centre: stenaCentre,
    })
    await screen.findByText('Jana Nováková')

    fail = true
    await act(async () => {
      await queryClient.refetchQueries()
    })

    expect(await screen.findByText("The list couldn't be loaded.")).toBeInTheDocument()
    expect(screen.queryByText('Jana Nováková')).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Today' })).toBeInTheDocument()
  })

  it('over 100: the rows there are, and how many more', async () => {
    open(() => ({ date: '2026-11-02', entries: [entryRow()], total: 124 }))

    expect(await screen.findByText('and 123 more')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Today · 124' })).toBeInTheDocument()
  })

  it('reads again every 30 s', async () => {
    const intervals = vi.spyOn(window, 'setInterval')
    const { seen } = open()

    await waitFor(() => {
      expect(seen.todays).toBe(1)
    })
    expect(intervals.mock.calls.some(([, ms]) => ms === 30_000)).toBe(true)
    intervals.mockRestore()
  })

  it('a row waiting for its undo shows the dots and keeps its place', async () => {
    const seen = seenEntries()
    server.use(...entriesHandlers(seen, { today: () => ({ date: '2026-11-02', entries: [entryRow()], total: 1 }) }))
    renderWithProviders(<TodayEntries undoingId={ENTRY_ID} onUndo={vi.fn()} />, { centre: stenaCentre })

    expect(await screen.findByRole('button', { name: 'Return entry: Jana Nováková' })).toHaveAttribute(
      'aria-busy',
      'true',
    )
  })
})
