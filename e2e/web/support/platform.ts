import { type APIRequestContext, type APIResponse, expect, type Page } from '@playwright/test'

import { accessToken, hostApi, signInStaff } from './stack.ts'

// The platform console (docs/superpowers/specs/2026-10-30-platform-administration-design.md) on its own host
// `platform.localhost` (api PLATFORM_HOST, web env PLATFORM_HOST). Only test-platform-admin (realm role
// platform_admin, password + OTP) reaches it; every other caller gets the api's unknown-route 404.

const PORT = process.env.E2E_WEB_PORT ?? '5173'

export const PLATFORM_HOST = 'platform.localhost'
const PLATFORM_ADMIN = 'test-platform-admin'

export const platformUrl = (path: string) => `http://${PLATFORM_HOST}:${PORT}${path}`

export type PlatformCentre = {
  id: string
  name: string
  slug: string
  customDomain: string | null
  webHost: string
  status: 'active' | 'suspended'
  suspendedAt: string | null
  adminStatus: 'none' | 'invited' | 'active'
}

export type CentreSnapshot = { id: string; kind: string; status: string; byteSize: number | null }
export type CentreRestore = { id: string; status: 'running' | 'completed' | 'failed'; failureCode: string | null }

// A slug no earlier run used (the created centres stay in the dev database, suspended).
export const uniqueSlug = (prefix: string) => `${prefix}-${Date.now().toString(36)}`

// A valid CreateCentreDto (design §7); `overrides` replace single fields.
export const centreBody = (slug: string, overrides: Record<string, unknown> = {}) => ({
  name: `QE centrum ${slug}`,
  slug,
  customDomain: null,
  addressStreet: 'Zkušební 1',
  addressPostalCode: '602 00',
  addressCity: 'Brno',
  firstAdminEmail: `spravce-${slug}@example.com`,
  currency: 'CZK',
  defaultLanguage: 'cs',
  timezone: 'Europe/Prague',
  ...overrides,
})

// The platform admin signs in on the platform host with password and OTP and lands on the centre list.
export const signInPlatform = async (page: Page) => {
  await page.goto(platformUrl('/'))
  await signInStaff(page, PLATFORM_ADMIN)
  await page.waitForURL(platformUrl('/centres'))
  await expect(page.getByRole('heading', { level: 1, name: 'Centra' })).toBeVisible()
}

// The platform api as test-platform-admin (direct grant with OTP), addressed to the platform host.
export const platformApi = async (request: APIRequestContext) => {
  const token = await accessToken(request, PLATFORM_ADMIN, { staff: true })
  const send = (method: 'GET' | 'POST', path: string, data?: unknown): Promise<APIResponse> => {
    const { url, headers } = hostApi(PLATFORM_HOST, path)
    return request.fetch(url, { method, headers: { ...headers, authorization: `Bearer ${token}` }, data })
  }
  const json = async <T>(response: APIResponse, status: number): Promise<T> => {
    expect(response.status(), `${response.url()} → ${await response.text()}`).toBe(status)
    return (await response.json()) as T
  }
  return {
    send,
    centres: async (query = 'pageSize=100') =>
      (await json<{ data: PlatformCentre[] }>(await send('GET', `/platform/centres?${query}`), 200)).data,
    centre: async (slug: string) => {
      const found = (await json<{ data: PlatformCentre[] }>(await send('GET', `/platform/centres?search=${slug}`), 200))
        .data
      const centre = found.find((c) => c.slug === slug)
      if (!centre) throw new Error(`centre ${slug} is not listed`)
      return centre
    },
    create: async (slug: string) =>
      json<PlatformCentre>(await send('POST', '/platform/centres', centreBody(slug)), 201),
    setStatus: async (centreId: string, action: 'suspend' | 'reactivate') =>
      json<PlatformCentre>(await send('POST', `/platform/centres/${centreId}/${action}`), 200),
    snapshots: async (centreId: string) =>
      (
        await json<{ data: CentreSnapshot[] }>(
          await send('GET', `/platform/centres/${centreId}/snapshots?pageSize=100`),
          200,
        )
      ).data,
    restore: async (restoreId: string) =>
      json<CentreRestore>(await send('GET', `/platform/restores/${restoreId}`), 200),
  }
}

export type PlatformApi = Awaited<ReturnType<typeof platformApi>>

// The api's answer for a centre resolved by its address (`<slug>.localhost`), the way a browser on that host asks.
export const centreHostGet = (request: APIRequestContext, slug: string, path: string) => {
  const { url, headers } = hostApi(`${slug}.localhost`, path)
  return request.get(url, { headers })
}
