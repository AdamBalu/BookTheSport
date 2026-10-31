import { readFileSync } from 'node:fs'

import { expect } from '@playwright/test'

import { type CentreClient, centreClient, expectApiError, SEED } from '../support/catalogue.ts'
import {
  arrange,
  K,
  PROFILE,
  qrOf,
  receptionClient,
  reseedCheckIn,
  test,
  THROWAWAY,
  THROWAWAY_ONLY,
  viewOf,
} from '../support/check-in.ts'
import { psql } from '../support/db.ts'
import { platformApi } from '../support/platform.ts'
import { SEVER_RECEPTION } from '../support/reception.ts'

// Who may reach check-in (XC-3, XC-16, XC-20, §6, §11.1) on the running api: other centres' ids and codes are unknown,
// support access stops at the customers' reads, the roles hold, and neither the log nor an event carries a code, a token
// or a name.

test.skip(!THROWAWAY, THROWAWAY_ONLY)

const PLATFORM_ADMIN = 'test-platform-admin'

test.afterAll(() => {
  reseedCheckIn()
})

const checkInRoutes = (version: number) =>
  [
    ['POST', '/reception/check-ins/lookup', { bookingId: K.k3 }],
    ['GET', '/reception/check-ins/arrivals', undefined],
    ['POST', `/reception/bookings/${K.k3}/check-in`, { expectedVersion: version, via: 'manual', siblings: [] }],
    ['POST', `/reception/bookings/${K.k3}/check-in/undo`, { expectedVersion: version }],
    ['POST', '/reception/check-in/kiosks', {}],
    ['DELETE', '/reception/check-in/kiosks/ce000000-0000-4000-8000-000000000001', undefined],
  ] as const

const expectAllRoutes = async (client: CentreClient, version: number, status: number) => {
  for (const [method, path, body] of checkInRoutes(version)) {
    const response = await client.send(method, path, body)
    expect(response.status(), `${method} ${path}`).toBe(status)
  }
}

test("another centre's bookings, codes, customers and tablets are unknown (XC-3)", async ({ request }) => {
  const jih = await receptionClient(request)
  const sever = await centreClient(request, SEVER_RECEPTION, 'sever')
  await arrange(jih, [K.k1, K.k4Kurt3, K.k4Kurt4])
  await arrange(sever, [K.s1], { activityId: SEED.severTennis })

  // A sever code, id, customer and sibling on jih.
  await expectApiError(await jih.send('POST', '/reception/check-ins/lookup', { qr: qrOf(K.s1) }), 404, 'NOT_FOUND')
  await expectApiError(await jih.send('POST', '/reception/check-ins/lookup', { bookingId: K.s1 }), 404, 'NOT_FOUND')
  await expectApiError(
    await jih.send('POST', `/reception/bookings/${K.s1}/check-in`, { expectedVersion: 0, via: 'manual', siblings: [] }),
    404,
    'NOT_FOUND',
  )
  const { version } = await viewOf(jih, K.k4Kurt3)
  await expectApiError(
    await jih.send('POST', `/reception/bookings/${K.k4Kurt3}/check-in`, {
      expectedVersion: version,
      via: 'manual',
      siblings: [{ bookingId: K.s1, expectedVersion: 0 }],
    }),
    404,
    'NOT_FOUND',
  )
  await expectApiError(
    await sever.send('GET', `/reception/check-ins/arrivals?customerProfileId=${PROFILE.jana}`),
    404,
    'NOT_FOUND',
  )

  // A jih member signed in on sever is not staff there: the unknown-route 404 on every check-in route.
  const janaView = await viewOf(jih, K.k1)
  const foreignStaff = await centreClient(request, 'test-reception', 'sever')
  await expectAllRoutes(foreignStaff, janaView.version, 404)
})

test("no token, a customer, and reception on the admin's kiosk route (§11.1)", async ({ request }) => {
  const jih = await receptionClient(request)
  await arrange(jih, [K.k3])
  const { version } = await viewOf(jih, K.k3)
  await expectAllRoutes(await centreClient(request, null), version, 401)
  await expectAllRoutes(await centreClient(request, 'test-customer', 'jih', { staff: false }), version, 404)
  await expectApiError(
    await jih.send('DELETE', '/reception/check-in/kiosks/ce000000-0000-4000-8000-000000000001'),
    403,
    'FORBIDDEN',
  )
})

test('a support grant holder is refused on every check-in route and may still read customers (XC-20, §11.1)', async ({
  request,
}) => {
  const admin = await centreClient(request, 'test-centre-admin')
  const jih = await receptionClient(request)
  await arrange(jih, [K.k3])
  const { version } = await viewOf(jih, K.k3)
  const closeOpen = async () => {
    const grants = await admin.json<{ id: string; state: string }[]>('GET', '/support-grants', 200)
    for (const grant of grants) {
      if (grant.state === 'pending') await admin.json('POST', `/support-grants/${grant.id}/decline`, 200)
      if (grant.state === 'active') await admin.json('POST', `/support-grants/${grant.id}/revoke`, 200)
    }
  }
  await closeOpen()
  const api = await platformApi(request)
  const centre = await api.centre('jih')
  const created = await api.send('POST', `/platform/centres/${centre.id}/support-requests`, {
    reason: 'QE ověřuje, že podpora nesmí na check-in.',
  })
  expect(created.status(), await created.text()).toBe(201)
  const { id } = (await created.json()) as { id: string }
  await admin.json('POST', `/support-grants/${id}/approve`, 200, { hours: 24 })
  try {
    const support = await centreClient(request, PLATFORM_ADMIN)
    expect((await support.send('POST', '/customers/search', { q: 'novotny' })).status()).toBe(200)
    await expectAllRoutes(support, version, 404)
    const self = await support.send('POST', '/reception/check-ins/lookup', { qr: qrOf(K.k3) })
    expect(self.status()).toBe(404)
  } finally {
    await closeOpen()
  }
})

test('a code, a token or a name never reaches the log, an event, an audit row or a URL (§6, §11.1, NFR-11)', async ({
  request,
}) => {
  const jih = await receptionClient(request)
  await arrange(jih, [K.k1, K.k3])
  const qrs = [qrOf(K.k1), qrOf(K.k3)]
  const paired = await jih.json<{ kiosk: { id: string }; token: string }>('POST', '/reception/check-in/kiosks', 201, {})
  await jih.json('POST', '/reception/check-ins/lookup', 200, { qr: qrs[1] })
  const { version } = await viewOf(jih, K.k3)
  const done = await jih.send('POST', `/reception/bookings/${K.k3}/check-in`, {
    expectedVersion: version,
    via: 'qr',
    siblings: [],
  })
  expect(done.status()).toBe(200)
  expect(done.headers()['cache-control']).toContain('no-store')

  const events = psql(
    `SELECT coalesce(string_agg(details::text, '|'), '') FROM booking_event WHERE booking_id IN ('${K.k1}', '${K.k3}')`,
  )
  const audit = psql(
    `SELECT coalesce(string_agg(x::text, '|'), '') FROM audit_log_entry x WHERE entity_id = '${paired.kiosk.id}'`,
  )
  for (const text of [events, audit]) {
    for (const secret of [...qrs, paired.token]) expect(text).not.toContain(secret)
    expect(text).not.toContain('Novotný')
  }
  expect(psql(`SELECT count(*) FROM checkin_kiosk WHERE token_hash = '${paired.token}'`)).toBe('0')

  const logFile = process.env.E2E_API_LOG
  if (logFile) {
    await new Promise((resolve) => setTimeout(resolve, 500))
    const log = readFileSync(logFile, 'utf8')
    for (const secret of [...qrs, paired.token]) expect(log).not.toContain(secret)
    for (const name of ['Novotný', 'Nováková', 'Vojtěch', 'Marková']) expect(log).not.toContain(name)
  }

  const admin = await centreClient(request, 'test-centre-admin')
  expect((await admin.send('DELETE', `/reception/check-in/kiosks/${paired.kiosk.id}`)).status()).toBe(204)
})

test('a lookup writes one coalesced booking_view; the arrivals list writes none (§2.3, XC-16)', async ({ request }) => {
  const jih = await receptionClient(request)
  await arrange(jih, [K.k2])
  const views = () =>
    Number(
      psql(
        `SELECT count(*) FROM audit_personal_data_access WHERE customer_profile_id = '${PROFILE.vojtech}' AND kind = 'booking_view'`,
      ),
    )
  const before = views()
  await jih.json('GET', '/reception/check-ins/arrivals', 200)
  expect(views()).toBe(before)
  await viewOf(jih, K.k2)
  const after = views()
  expect(after).toBeLessThanOrEqual(before + 1)
  await viewOf(jih, K.k2)
  expect(views()).toBe(after)
})
