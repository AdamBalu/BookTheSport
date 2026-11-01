import { getI18n } from 'react-i18next'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import {
  lipovaRow,
  lipovaSnapshots,
  restoreHandlers,
  restoreStartFailsHandler,
  snapshotsListHandler,
} from 'src/test/mocks/platform.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'

import { RestoreDialog } from './RestoreDialog'
import { RESTORE_POLL_MS } from './useRestoreRun'

import type { CreateRestoreDto } from 'src/api/model'

const [, newest, , older, preRestore] = lipovaSnapshots

const renderDialog = (snapshots = lipovaSnapshots) => {
  const queries: string[] = []
  server.use(snapshotsListHandler(snapshots, (centreId, params) => queries.push(`${centreId}?${params.toString()}`)))
  const onClose = vi.fn()
  const user = userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) })
  renderWithProviders(<RestoreDialog centre={lipovaRow} onClose={onClose} />)
  return { user, onClose, queries }
}

const dialog = () => screen.getByRole('dialog', { name: 'Restore from backup · Tenisový klub Lipová' })

// Opens the dialog on the newest backup and presses "Restore data".
const startRestore = async () => {
  const rendered = renderDialog()
  await within(dialog()).findByRole('radiogroup')
  await rendered.user.click(within(dialog()).getByRole('button', { name: 'Restore data' }))
  return rendered
}

// One poll interval passes; the next GET /platform/restores/:id goes out.
const nextPoll = () => act(() => vi.advanceTimersByTimeAsync(RESTORE_POLL_MS))

describe('RestoreDialog', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('lists only the ready backups, as the mockup draws them, the newest one chosen', async () => {
    await act(() => getI18n().changeLanguage('cs'))
    const { queries } = renderDialog()

    const list = await screen.findByRole('radiogroup', { name: 'Zálohy' })
    const choices = within(list).getAllByRole('radio')
    expect(choices).toHaveLength(3)
    expect(within(list).getByText('29. 10. 2026 · 22:10')).toBeInTheDocument()
    expect(within(list).getByText('Ruční export · 48 MB')).toBeInTheDocument()
    expect(within(list).getByText('15. 10. 2026 · 08:00')).toBeInTheDocument()
    expect(within(list).getByText('1. 10. 2026 · 18:42')).toBeInTheDocument()
    expect(within(list).getByText('Před obnovením · 45 MB')).toBeInTheDocument()
    expect(within(list).queryByText('30. 10. 2026 · 09:00')).not.toBeInTheDocument()
    expect(choices[0]).toBeChecked()

    const cs = screen.getByRole('dialog', { name: 'Obnovit ze zálohy · Tenisový klub Lipová' })
    expect(within(cs).getByText(/Centrum zůstane pozastavené/)).toBeInTheDocument()
    expect(within(cs).getByRole('button', { name: 'Zrušit' })).toBeInTheDocument()
    expect(within(cs).getByRole('button', { name: 'Obnovit data' })).toBeEnabled()
    expect(queries).toEqual([`${lipovaRow.id}?pageSize=100`])
  })

  it('says there is no ready backup and offers no restore', async () => {
    renderDialog(lipovaSnapshots.filter(({ status }) => status !== 'ready'))

    expect(await within(dialog()).findByText(/There is no ready backup yet/)).toBeInTheDocument()
    expect(within(dialog()).queryByRole('radiogroup')).not.toBeInTheDocument()
    expect(within(dialog()).getByRole('button', { name: 'Restore data' })).toBeDisabled()
  })

  it('shows the list shape while the backups load', async () => {
    renderDialog()

    expect(within(dialog()).getByLabelText('Loading')).toHaveAttribute('aria-busy', 'true')
    expect(await within(dialog()).findByRole('radiogroup', { name: 'Backups' })).toBeInTheDocument()
  })

  it('restores the chosen backup, polls until it completes, then closes', async () => {
    const starts: CreateRestoreDto[] = []
    const polls: string[] = []
    server.use(
      ...restoreHandlers(
        [
          { status: 'running', failureCode: null },
          { status: 'completed', failureCode: null },
        ],
        (body) => starts.push(body),
        (id) => polls.push(id),
      ),
    )
    const { user, onClose } = renderDialog()

    await user.click(await within(dialog()).findByRole('radio', { name: /15\/10\/2026/ }))
    await user.click(within(dialog()).getByRole('button', { name: 'Restore data' }))

    expect(await within(dialog()).findByRole('button', { name: 'Restoring…' })).toHaveAttribute('aria-busy', 'true')
    expect(within(dialog()).getByRole('button', { name: 'Cancel' })).toBeDisabled()
    expect(starts).toEqual([{ snapshotId: older?.id }])

    await nextPoll()
    await waitFor(() => {
      expect(polls).toHaveLength(1)
    })
    expect(onClose).not.toHaveBeenCalled()

    await nextPoll()
    expect(
      await screen.findByText("Tenisový klub Lipová's data is restored. The centre stays suspended."),
    ).toBeVisible()
    expect(polls).toEqual(['c3d4e5f6-0000-4000-8000-000000000001', 'c3d4e5f6-0000-4000-8000-000000000001'])
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('tells the admin to run the restore again when erasures were not applied', async () => {
    server.use(...restoreHandlers([{ status: 'failed', failureCode: 'ERASURE_REAPPLY_FAILED' }]))
    await startRestore()
    await nextPoll()

    expect(
      await screen.findByText(
        'The restore failed. Data erased since the snapshot was not erased again. Run the restore again.',
      ),
    ).toBeInTheDocument()
  })

  it('says why a restore failed and stays open', async () => {
    server.use(...restoreHandlers([{ status: 'failed', failureCode: 'RESTORE_ACCOUNT_CONFLICT' }]))
    const { onClose } = await startRestore()
    await nextPoll()

    expect(
      await screen.findByText(
        'The restore failed. The backup cannot be restored; one of its accounts now belongs to someone else.',
      ),
    ).toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()
    expect(within(dialog()).getByRole('button', { name: 'Restore data' })).toBeEnabled()
  })

  it('shows the api refusal when the restore cannot start', async () => {
    server.use(restoreStartFailsHandler(409, 'DATA_JOB_RUNNING'))
    await startRestore()

    expect(
      await screen.findByText('An export or restore is already running for this centre. Wait until it finishes.'),
    ).toBeInTheDocument()
  })

  it('keeps polling through a failed poll and completes', async () => {
    const polls: string[] = []
    server.use(
      ...restoreHandlers(['error', { status: 'completed', failureCode: null }], undefined, (id) => polls.push(id)),
    )
    const { onClose } = await startRestore()
    await nextPoll()
    await waitFor(() => {
      expect(polls).toHaveLength(1)
    })
    expect(within(dialog()).getByRole('button', { name: 'Restoring…' })).toBeInTheDocument()

    await act(() => vi.advanceTimersByTimeAsync(RESTORE_POLL_MS * 2))
    expect(await screen.findByText(/data is restored/)).toBeInTheDocument()
    expect(polls).toHaveLength(2)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('cannot be closed while the restore runs', async () => {
    server.use(...restoreHandlers([{ status: 'running', failureCode: null }]))
    const { user, onClose } = await startRestore()
    await within(dialog()).findByRole('button', { name: 'Restoring…' })

    await user.keyboard('{Escape}')
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Close' }))
    expect(within(dialog()).getByRole('button', { name: 'Close' })).toBeDisabled()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('starts one restore when the form is submitted twice before a re-render', async () => {
    const starts: CreateRestoreDto[] = []
    server.use(...restoreHandlers([{ status: 'completed', failureCode: null }], (body) => starts.push(body)))
    renderDialog()

    await within(dialog()).findByRole('radiogroup')
    // A submit event bubbles from the button to the form, like Enter or a click would send it.
    const submit = within(dialog()).getByRole('button', { name: 'Restore data' })
    act(() => {
      fireEvent.submit(submit)
      fireEvent.submit(submit)
    })
    await nextPoll()

    expect(await screen.findByText(/data is restored/)).toBeInTheDocument()
    expect(starts).toEqual([{ snapshotId: newest?.id }])
  })

  it('names the kind of every backup', async () => {
    renderDialog(
      [preRestore].flatMap((row) => (row ? [{ ...row, kind: 'pre_import' as const, byteSize: 495_000 }] : [])),
    )

    expect(await within(dialog()).findByText('Before an import · 0.5 MB')).toBeInTheDocument()
  })
})
