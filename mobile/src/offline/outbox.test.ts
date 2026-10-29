import { QueryClient } from '@tanstack/react-query'

import { Role } from 'src/auth/role.enum'
import { bindAuth } from 'src/common/http'
import { useSnackbarStore } from 'src/common/snackbar.store'
import { mockAuth } from 'src/test/auth.mock'
import { createItemFailsHandler, createItemHandler } from 'src/test/mocks/demo.mock'
import { server } from 'src/test/server'

import { enqueue, getOutboxEntries, replayOutbox, useOutboxStore } from './outbox'

import 'src/features/demo/demo.outbox'

const replay = () => replayOutbox(new QueryClient())

describe('outbox replay', () => {
  beforeEach(() => {
    const { accessToken } = mockAuth([Role.ProductsAdmin])
    bindAuth({ getAccessToken: () => Promise.resolve(accessToken), refresh: () => Promise.resolve(undefined) })
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] })
  })
  afterEach(() => {
    jest.useRealTimers()
  })

  it('sends the queued entry and drops it on success', async () => {
    const posted = jest.fn()
    server.use(createItemHandler(posted))
    enqueue('demo.create', { name: 'Padel court 1' })

    await replay()

    expect(posted).toHaveBeenCalledWith({ name: 'Padel court 1' })
    expect(getOutboxEntries()).toEqual([])
    expect(useOutboxStore.getState().size).toBe(0)
  })

  it('keeps the entry on a transient failure and counts the attempt', async () => {
    server.use(createItemFailsHandler(503))
    enqueue('demo.create', { name: 'Padel court 1' })

    await replay()

    expect(getOutboxEntries()).toEqual([expect.objectContaining({ kind: 'demo.create', attempts: 1 })])
    expect(useOutboxStore.getState().size).toBe(1)
  })

  it('dead-letters a business rejection and tells the user', async () => {
    server.use(createItemFailsHandler(400))
    enqueue('demo.create', { name: 'Padel court 1' })

    await replay()

    expect(getOutboxEntries()).toEqual([])
    expect(useSnackbarStore.getState().message).toBe(
      'A change made offline was rejected by the server and was not saved.',
    )
  })
})
