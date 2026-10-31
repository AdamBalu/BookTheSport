import axios, { type AxiosRequestConfig, isAxiosError } from 'axios'

import { env } from 'src/config/env'
import { apiErrorCode } from 'src/utils/apiError'

let accessTokenProvider: () => string | undefined = () => undefined
export const setAccessTokenProvider = (fn: () => string | undefined) => (accessTokenProvider = fn)

type SessionRecovery = { renew: () => Promise<string | null>; end: () => Promise<void>; leave: () => Promise<void> }
let sessionRecovery: SessionRecovery = {
  renew: () => Promise.resolve(null),
  end: () => Promise.resolve(),
  leave: () => Promise.resolve(),
}
export const setSessionRecovery = (recovery: SessionRecovery) => (sessionRecovery = recovery)

const UNAUTHORIZED = 401
const KIOSK_TOKEN_HEADER = 'X-Kiosk-Token'
const OWN_ACCOUNT_PATH = /^\/me(\/|$)/u

// axios keeps unknown config keys when it re-sends a request, so the retry carries the mark.
type RenewableConfig = AxiosRequestConfig & { sessionRenewed?: boolean }

export const http = axios.create({ baseURL: env.API_URL })

// A tablet's request carries its kiosk token and nothing else, even when someone is signed in on the device.
http.interceptors.request.use((config) => {
  const token = accessTokenProvider()
  if (token && !config.headers.has(KIOSK_TOKEN_HEADER)) config.headers.Authorization = `Bearer ${token}`
  return config
})

// A 401 to a request that carried a token: the api no longer accepts the session. One silent renewal and one retry,
// then the session ends instead of every screen showing the generic error.
//
// The caller's own login is being deleted (a stale token after "Smazat"): sign out without a word. Only on the caller's
// own routes: on a staff route the same code is about the member being edited.
http.interceptors.response.use(undefined, async (error: unknown) => {
  if (
    apiErrorCode(error) === 'ACCOUNT_ERASURE_PENDING' &&
    isAxiosError(error) &&
    OWN_ACCOUNT_PATH.test(error.config?.url ?? '')
  )
    await sessionRecovery.leave()
  if (!isAxiosError(error) || error.response?.status !== UNAUTHORIZED || !error.config?.headers.Authorization)
    throw error
  const config: RenewableConfig = error.config
  if (!config.sessionRenewed && (await sessionRecovery.renew()) !== null) {
    const retry: RenewableConfig = { ...config, sessionRenewed: true }
    return http.request(retry)
  }
  await sessionRecovery.end()
  throw error
})

// A request sent as the page goes away (pagehide): the browser finishes it after the document is gone, so it carries
// the bearer itself and nobody waits for the answer.
export const sendOnLeave = (method: 'DELETE', url: string) => {
  const token = accessTokenProvider()
  void fetch(`${env.API_URL}${url}`, {
    method,
    keepalive: true,
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  }).catch(() => undefined)
}

// The same request handed to a service worker, which outlives the page and sends it a moment later, unless a window on
// the path `unlessOpen` is there by then: only that tells a reload from a closed tab.
export const sendAfterLeaving = (worker: ServiceWorker, method: 'DELETE', url: string, unlessOpen: string) => {
  worker.postMessage({ method, url: `${env.API_URL}${url}`, token: accessTokenProvider(), unlessOpen })
}

export const customInstance = <T>(config: AxiosRequestConfig): Promise<T> =>
  http.request<T>(config).then(({ data }) => data)
