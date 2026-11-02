import { AxiosError, type AxiosResponse } from 'axios'
import { vi } from 'vitest'

import { queryClient } from './queryClient'

const refusal = (code: string, status = 404) =>
  new AxiosError('refused', undefined, undefined, undefined, {
    status,
    data: { code, message: code },
  } as AxiosResponse)

const failQuery = (error: Error) =>
  queryClient
    .query({
      queryKey: [crypto.randomUUID()],
      retry: false,
      queryFn: () => Promise.reject(error),
    })
    .catch(() => undefined)

const failMutation = (error: Error) =>
  queryClient
    .getMutationCache()
    .build(queryClient, { retry: false, mutationFn: () => Promise.reject(error) })
    .execute(undefined)
    .catch(() => undefined)

describe('a MODULE_OFF answer under an open tab (design §9.7)', () => {
  const reload = vi.fn()

  beforeEach(() => {
    reload.mockReset()
    window.sessionStorage.clear()
    vi.stubGlobal('location', { reload })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    vi.useRealTimers()
    queryClient.clear()
  })

  it('reloads once from a query', async () => {
    await failQuery(refusal('MODULE_OFF'))

    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('reloads once from a mutation', async () => {
    await failMutation(refusal('MODULE_OFF'))

    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('does not reload again within the minute, and does after it', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-02T10:00:00Z'))
    await failQuery(refusal('MODULE_OFF'))
    vi.setSystemTime(new Date('2026-11-02T10:00:59Z'))
    await failQuery(refusal('MODULE_OFF'))
    expect(reload).toHaveBeenCalledTimes(1)

    vi.setSystemTime(new Date('2026-11-02T10:01:01Z'))
    await failQuery(refusal('MODULE_OFF'))
    expect(reload).toHaveBeenCalledTimes(2)
  })

  it('does nothing when storage throws: no crash, no reload', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked')
    })

    await failQuery(refusal('MODULE_OFF'))

    expect(reload).not.toHaveBeenCalled()
  })

  it('does not reload for any other refusal', async () => {
    await failQuery(refusal('RESOURCE_NOT_FOUND'))
    await failMutation(new Error('network'))

    expect(reload).not.toHaveBeenCalled()
  })
})
