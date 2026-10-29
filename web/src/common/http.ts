import axios, { type AxiosRequestConfig } from 'axios'

import { env } from 'src/config/env'

let accessTokenProvider: () => string | undefined = () => undefined
export const setAccessTokenProvider = (fn: () => string | undefined) => (accessTokenProvider = fn)

export const http = axios.create({ baseURL: env.API_URL })

http.interceptors.request.use((config) => {
  const token = accessTokenProvider()
  if (token) config.headers.Authorization = `Bearer ${token}`
  return config
})

export const customInstance = <T>(config: AxiosRequestConfig): Promise<T> =>
  http.request<T>(config).then(({ data }) => data)
