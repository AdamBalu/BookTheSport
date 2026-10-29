import axios, { type AxiosRequestConfig, type InternalAxiosRequestConfig, isAxiosError } from 'axios'

import { env } from 'src/config/env'

type AuthBinding = {
  /** The current access token, refreshed proactively when it is about to expire. */
  getAccessToken: () => Promise<string | undefined>
  /** Forces a refresh after a 401; resolves to the new access token, or undefined when the session is gone. */
  refresh: () => Promise<string | undefined>
}

let auth: AuthBinding = { getAccessToken: () => Promise.resolve(undefined), refresh: () => Promise.resolve(undefined) }
export const bindAuth = (binding: AuthBinding) => {
  auth = binding
}

// ONE shared axios instance; nothing else in the app creates HTTP clients for the api.
export const http = axios.create({ baseURL: env.API_URL })

http.interceptors.request.use(async (config) => {
  const token = await auth.getAccessToken()
  if (token) config.headers.Authorization = `Bearer ${token}`
  return config
})

const RETRIED = Symbol('retried')
type RetriableConfig = InternalAxiosRequestConfig & { [RETRIED]?: boolean }

// One retry on 401 after a refresh; a failed refresh signs out (inside auth.refresh) and the 401 propagates.
http.interceptors.response.use(undefined, async (error: unknown) => {
  if (!isAxiosError(error) || error.response?.status !== 401 || error.config === undefined) throw error
  const config: RetriableConfig = error.config
  if (config[RETRIED]) throw error
  const token = await auth.refresh()
  if (!token) throw error
  config[RETRIED] = true
  config.headers.set('Authorization', `Bearer ${token}`)
  return http.request(config)
})

export const customInstance = <T>(config: AxiosRequestConfig): Promise<T> =>
  http.request<T>(config).then(({ data }) => data)
