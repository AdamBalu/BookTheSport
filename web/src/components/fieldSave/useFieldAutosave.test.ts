import { act, renderHook } from '@testing-library/react'

import { useFieldAutosave } from './useFieldAutosave'

import type { FieldSaveError } from './fieldSave'

const FAILED: FieldSaveError = { message: 'Uložení se nezdařilo.', action: 'retry' }

// A save that settles when the test says so.
const deferredSave = () => {
  const calls: { value: number; resolve: () => void; reject: () => void }[] = []
  const save = vi.fn(
    (value: number) =>
      new Promise<void>((resolve, reject) => {
        calls.push({
          value,
          resolve,
          reject: () => {
            reject(new Error('failed'))
          },
        })
      }),
  )
  return { save, calls }
}

const renderAutosave = () => {
  const { save, calls } = deferredSave()
  const { result } = renderHook(() => useFieldAutosave({ initial: 15, save, describe: () => FAILED }))
  return { save, calls, result }
}

const settle = async (run: () => void, ms = 0) => {
  await act(async () => {
    run()
    await Promise.resolve()
    vi.advanceTimersByTime(ms)
  })
}

describe('useFieldAutosave', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('skips the loader for a quick save, shows the check and clears it after the hold', async () => {
    const { save, calls, result } = renderAutosave()

    act(() => {
      result.current.commit(15)
    })
    expect(save).not.toHaveBeenCalled()

    act(() => {
      result.current.commit(20)
    })
    await settle(() => calls[0]?.resolve(), 100)
    expect(result.current.status).toEqual({ state: 'saved' })
    await settle(() => undefined, 470 + 1500 + 160)
    expect(result.current.status).toEqual({ state: 'idle' })
  })

  it('shows the loader after its delay and keeps it at least its minimum', async () => {
    const { calls, result } = renderAutosave()

    act(() => {
      result.current.commit(20)
    })
    await settle(() => undefined, 299)
    expect(result.current.status).toEqual({ state: 'idle' })
    await settle(() => undefined, 1)
    expect(result.current.status).toEqual({ state: 'saving' })
    await settle(() => calls[0]?.resolve(), 100)
    expect(result.current.status).toEqual({ state: 'saving' })
    await settle(() => undefined, 300)
    expect(result.current.status).toEqual({ state: 'saved' })
  })

  it('runs one save at a time; the newest waiting value replaces an older one', async () => {
    const { save, calls, result } = renderAutosave()

    act(() => {
      result.current.commit(20)
      result.current.commit(25)
      result.current.commit(30)
    })
    expect(save).toHaveBeenCalledTimes(1)
    await settle(() => calls[0]?.resolve())
    expect(save.mock.calls.map(([value]) => value)).toEqual([20, 30])
  })

  it('shows a failure with its description and saves the same value again on retry', async () => {
    const { save, calls, result } = renderAutosave()

    act(() => {
      result.current.commit(20)
    })
    await settle(() => calls[0]?.reject())
    expect(result.current.status).toEqual({ state: 'error', error: FAILED })

    await settle(() => {
      result.current.retry()
    })
    expect(save.mock.calls.map(([value]) => value)).toEqual([20, 20])
    await settle(() => calls[1]?.resolve())
    expect(result.current.status).toEqual({ state: 'saved' })
  })
})
