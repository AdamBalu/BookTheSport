import { http as mswHttp, HttpResponse } from 'msw'
import { QueryClient } from '@tanstack/react-query'

import { bindAuth, http } from 'src/common/http'
import { useSnackbarStore } from 'src/common/snackbar.store'
import { mockAuth } from 'src/test/auth.mock'
import { TEST_API_URL } from 'src/test/fakes'
import { server } from 'src/test/server'

import { enqueue, getOutboxEntries, registerOutboxHandler, replayOutbox, useOutboxStore } from './outbox'

// A test-only outbox kind over the shared http instance; features register theirs the same way on import.
const KIND = 'test.create'
const OUTBOX_TEST_URL = `${TEST_API_URL}/outbox-test`
registerOutboxHandler(KIND, { run: (payload) => http.post('/outbox-test', payload), invalidates: [] })

const isAuthorized = (request: Request) => request.headers.get('Authorization')?.startsWith('Bearer ') === true

const replay = () => replayOutbox(new QueryClient())

describe('outbox replay', () => {
  beforeEach(() => {
    const { accessToken } = mockAuth([])
    bindAuth({ getAccessToken: () => Promise.resolve(accessToken), refresh: () => Promise.resolve(undefined) })
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] })
  })
  afterEach(() => {
    jest.useRealTimers()
  })

  it('sends the queued entry and drops it on success', async () => {
    const posted = jest.fn()
    server.use(
      mswHttp.post(OUTBOX_TEST_URL, async ({ request }) => {
        if (!isAuthorized(request)) return new HttpResponse(null, { status: 401 })
        posted(await request.json())
        return new HttpResponse(null, { status: 201 })
      }),
    )
    enqueue(KIND, { name: 'Padel court 1' })

    await replay()

    expect(posted).toHaveBeenCalledWith({ name: 'Padel court 1' })
    expect(getOutboxEntries()).toEqual([])
    expect(useOutboxStore.getState().size).toBe(0)
  })

  it('keeps the entry on a transient failure and counts the attempt', async () => {
    server.use(mswHttp.post(OUTBOX_TEST_URL, () => new HttpResponse(null, { status: 503 })))
    enqueue(KIND, { name: 'Padel court 1' })

    await replay()

    expect(getOutboxEntries()).toEqual([expect.objectContaining({ kind: KIND, attempts: 1 })])
    expect(useOutboxStore.getState().size).toBe(1)
  })

  it('dead-letters a business rejection and tells the user', async () => {
    server.use(mswHttp.post(OUTBOX_TEST_URL, () => new HttpResponse(null, { status: 400 })))
    enqueue(KIND, { name: 'Padel court 1' })

    await replay()

    expect(getOutboxEntries()).toEqual([])
    expect(useOutboxStore.getState().size).toBe(0)
    expect(useSnackbarStore.getState().message).toBe(
      'A change made offline was rejected by the server and was not saved.',
    )
  })
})
