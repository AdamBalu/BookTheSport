import { createHash } from 'node:crypto'

import { type APIRequestContext, expect, type Page } from '@playwright/test'

import { type CentreClient, centreClient, expectApiError } from '../support/catalogue.ts'
import {
  arrange,
  browserWithCode,
  cameraPage,
  K,
  liveAttendance,
  qrOf,
  receptionClient,
  reseedCheckIn,
  setRules,
  signInDesk,
  statusOf,
  test,
  THROWAWAY,
  THROWAWAY_ONLY,
} from '../support/check-in.ts'
import { psql } from '../support/db.ts'
import { SEVER_RECEPTION } from '../support/reception.ts'
import { centreUrl, hostApi, KEYCLOAK_AUTH_URL } from '../support/stack.ts'

// Self check-in at a paired tablet (CHK-0, §2.7; screen-kiosk-self-check-in, G-K12, G-K16 to G-K19). The tablet's camera
// is Chromium's fake device showing one code per browser. A tablet paired through the api gets its token in localStorage
// as the dialog stores it; the dialog's own pairing and sign-out have a test of their own.

test.skip(!THROWAWAY, THROWAWAY_ONLY)

const TOKEN_KEY = 'bts-kiosk-token'
const ADMIN = 'test-centre-admin'
type Paired = { kiosk: { id: string }; token: string }

test.afterEach(() => {
  setRules('jih', 'when_needed', true)
})

test.afterAll(() => {
  reseedCheckIn()
})

const pair = (client: CentreClient) => client.json<Paired>('POST', '/reception/check-in/kiosks', 201, {})

const disconnect = async (request: APIRequestContext, kioskId: string) => {
  const admin = await centreClient(request, ADMIN)
  const response = await admin.send('DELETE', `/reception/check-in/kiosks/${kioskId}`)
  expect(response.status()).toBe(204)
}

const selfCheckIn = (request: APIRequestContext, token: string | null, qr: string, slug = 'jih') => {
  const { url, headers } = hostApi(`${slug}.localhost`, '/self-check-in')
  return request.post(url, { headers: { ...headers, ...(token ? { 'x-kiosk-token': token } : {}) }, data: { qr } })
}

// The tablet with this code in front of its camera, as the dialog leaves it: the token in storage, nobody signed in.
const tablet = async (qr: string, token: string, run: (page: Page) => Promise<void>) => {
  const browser = await browserWithCode(qr)
  try {
    const page = await cameraPage(browser)
    await page.goto(centreUrl('jih', '/self-check-in'))
    await page.evaluate(
      ([key, value]) => {
        localStorage.setItem(key ?? '', value ?? '')
      },
      [TOKEN_KEY, token],
    )
    await page.reload()
    await run(page)
  } finally {
    await browser.close()
  }
}

test('pairing from the avatar menu signs the desk out; the tablet checks a paid booking in (G-K12, G-K18)', async ({
  request,
}) => {
  const client = await receptionClient(request)
  await arrange(client, [K.k1])
  const browser = await browserWithCode(qrOf(K.k1))
  try {
    const page = await cameraPage(browser)
    await page.goto(centreUrl('jih', '/check-in'))
    await signInDesk(page, 'test-reception')
    await page.getByRole('button', { name: /^Účet:/ }).click()
    await page.getByRole('menuitem', { name: 'Samoobslužný režim na tomto zařízení' }).click()
    const dialog = page.getByRole('dialog', { name: 'Samoobslužný režim' })
    await expect(dialog.getByText(/Potom vás odhlásíme\./)).toBeVisible()
    await dialog.getByRole('button', { name: 'Přepnout tablet' }).click()

    await page.waitForURL(/\/self-check-in/)
    const token = await page.evaluate((key) => localStorage.getItem(key), TOKEN_KEY)
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/)
    // Only the hash is stored.
    const hash = createHash('sha256')
      .update(token ?? '')
      .digest('hex')
    expect(psql(`SELECT count(*) FROM checkin_kiosk WHERE token_hash = '${hash}'`)).toBe('1')

    // The code in front of the camera: welcome, with the first name only.
    await expect(page.getByRole('heading', { name: 'Vítejte!' })).toBeVisible({ timeout: 20_000 })
    await expect(page.getByText('Jana', { exact: true })).toBeVisible()
    await expect(page.getByText(/^Badminton · Kurt 1 · /)).toBeVisible()
    await expect(page.getByText(/Nováková/)).toHaveCount(0)
    await expect(page.getByText(/^Skenovat další za \d s$/)).toBeVisible()
    expect(statusOf(K.k1)).toBe('checked_in')
    expect(liveAttendance(K.k1)).toEqual(['self_service'])
    expect(
      psql(`SELECT actor_kind FROM booking_event WHERE booking_id = '${K.k1}' AND to_status = 'checked_in'
      ORDER BY created_at DESC LIMIT 1`),
    ).toBe('customer')

    // The same code still held up when the countdown ends: it says so and writes nothing more.
    await expect(page.getByText('Check-in už proběhl')).toBeVisible({ timeout: 15_000 })
    expect(liveAttendance(K.k1)).toEqual(['self_service'])

    // The staff member is really gone: a staff page asks for the password again.
    await page.goto(centreUrl('jih', '/calendar'))
    await page.waitForURL(KEYCLOAK_AUTH_URL)
    await expect(page.locator('#password')).toBeVisible()

    const kioskId = psql(`SELECT id FROM checkin_kiosk WHERE token_hash = '${hash}'`)
    await disconnect(request, kioskId)
  } finally {
    await browser.close()
  }
})

test('each refusal: desk, too early, ended, an unknown code, self check-in off; nothing names why (G-K18, G-K19)', async ({
  request,
}) => {
  test.setTimeout(180_000)
  const client = await receptionClient(request)
  const { kiosk, token } = await pair(client)
  try {
    await arrange(client, [K.k2])
    await tablet(qrOf(K.k2), token, async (page) => {
      await expect(page.getByRole('heading', { name: 'Zastavte se prosím na recepci' })).toBeVisible({
        timeout: 20_000,
      })
      await expect(page.getByText(/Studenti|student|platnost|Vojtěch|Beneš|Kč/)).toHaveCount(0)
      await expect(page.getByText(/^Skenovat další za \d s$/)).toBeVisible()
    })
    expect(statusOf(K.k2)).toBe('confirmed_paid')

    await arrange(client, [K.k3])
    await tablet(qrOf(K.k3), token, async (page) => {
      await expect(page.getByRole('heading', { name: 'Zastavte se prosím na recepci' })).toBeVisible({
        timeout: 20_000,
      })
      await expect(page.getByText(/Kč|Filip|Novotný/)).toHaveCount(0)
    })

    await arrange(client, [K.k1], { fromMinutes: 120 })
    await tablet(qrOf(K.k1), token, async (page) => {
      await expect(page.getByText(/^Check-in začne v \d/)).toBeVisible({ timeout: 20_000 })
      await expect(page.getByText('Hodinu před začátkem rezervace.')).toBeVisible()
    })

    await arrange(client, [K.k5], { fromMinutes: -70 })
    await tablet(qrOf(K.k5), token, async (page) => {
      await expect(page.getByText('Rezervace už skončila')).toBeVisible({ timeout: 20_000 })
      await expect(page.getByText('S check-inem vám pomůže recepce.')).toBeVisible()
    })

    await tablet(qrOf(K.s1), token, async (page) => {
      await expect(page.getByText('Tento kód tu neznáme')).toBeVisible({ timeout: 20_000 })
    })

    // Any other QR the camera sees leaves the tablet with no request.
    await tablet('https://example.com/not-ours', token, async (page) => {
      let requests = 0
      page.on('request', (sent) => {
        if (sent.url().endsWith('/self-check-in') && sent.method() === 'POST') requests += 1
      })
      await expect(page.getByText('Tento kód tu neznáme')).toBeVisible({ timeout: 20_000 })
      expect(requests).toBe(0)
    })

    setRules('jih', 'when_needed', false)
    await arrange(client, [K.k1])
    await tablet(qrOf(K.k1), token, async (page) => {
      await expect(page.getByText('Samoobslužný check-in je teď vypnutý')).toBeVisible({ timeout: 20_000 })
    })
    expect(statusOf(K.k1)).toBe('confirmed_paid')
  } finally {
    setRules('jih', 'when_needed', true)
    await disconnect(request, kiosk.id)
  }
})

test("the order's other court checks in with it when it has no reason (§2.7)", async ({ request }) => {
  const client = await receptionClient(request)
  const { kiosk, token } = await pair(client)
  try {
    await arrange(client, [K.k4Kurt3, K.k4Kurt4])
    await tablet(qrOf(K.k4Kurt3), token, async (page) => {
      await expect(page.getByRole('heading', { name: 'Vítejte!' })).toBeVisible({ timeout: 20_000 })
      await expect(page.getByText(/Kurt 3, Kurt 4/)).toBeVisible()
    })
    expect(statusOf(K.k4Kurt4)).toBe('checked_in')
    expect(liveAttendance(K.k4Kurt4)).toEqual(['self_service'])
  } finally {
    await disconnect(request, kiosk.id)
  }
})

test('a lost network and a server failure keep the token and return to scanning (Review Focus 4)', async ({
  request,
}) => {
  const client = await receptionClient(request)
  const { kiosk, token } = await pair(client)
  try {
    await arrange(client, [K.k1])
    const browser = await browserWithCode(qrOf(K.k1))
    try {
      const page = await cameraPage(browser)
      await page.route('**/api/self-check-in', (route) => route.abort('internetdisconnected'))
      await page.goto(centreUrl('jih', '/self-check-in'))
      await page.evaluate(
        ([key, value]) => {
          localStorage.setItem(key ?? '', value ?? '')
        },
        [TOKEN_KEY, token],
      )
      await page.reload()
      await expect(page.getByText('Spojení se nezdařilo')).toBeVisible({ timeout: 20_000 })
      expect(await page.evaluate((key) => localStorage.getItem(key), TOKEN_KEY)).toBe(token)
      await page.unroute('**/api/self-check-in')
      await page.route('**/api/self-check-in', (route) => route.fulfill({ status: 500, json: { code: 'INTERNAL' } }))
      // After the countdown it scans again: a 500 reads the same and still keeps the token.
      await expect(page.getByText(/^Skenovat další za \d s$/)).toBeVisible()
      await page.waitForTimeout(7000)
      await expect(page.getByText('Spojení se nezdařilo')).toBeVisible({ timeout: 15_000 })
      expect(await page.evaluate((key) => localStorage.getItem(key), TOKEN_KEY)).toBe(token)
      await page.unroute('**/api/self-check-in')
      await expect(page.getByRole('heading', { name: 'Vítejte!' })).toBeVisible({ timeout: 25_000 })
    } finally {
      await browser.close()
    }
  } finally {
    await disconnect(request, kiosk.id)
  }
})

test('after "Odpojit" the next scan unpairs the tablet: the token goes, staff sign-in remains (G-K16, G-K19)', async ({
  request,
}) => {
  const client = await receptionClient(request)
  const { kiosk, token } = await pair(client)
  await arrange(client, [K.k1])
  await disconnect(request, kiosk.id)
  await tablet(qrOf(K.k1), token, async (page) => {
    await expect(page.getByText('Tento tablet není spárovaný.')).toBeVisible({ timeout: 20_000 })
    await expect(page.getByRole('link', { name: 'Přihlášení personálu' })).toHaveAttribute('href', '/check-in')
    expect(await page.evaluate((key) => localStorage.getItem(key), TOKEN_KEY)).toBeNull()
  })
  expect(statusOf(K.k1)).toBe('confirmed_paid')
})

test('"Odpojit" on the rules card takes the tablet off the list, with a confirm (G-K20)', async ({ page, request }) => {
  const client = await receptionClient(request)
  const { kiosk } = await pair(client)
  await page.goto(centreUrl('jih', '/admin/booking-rules'))
  await signInDesk(page, ADMIN)
  await expect(page.getByRole('button', { name: /^Odpojit tablet spárovaný / }).first()).toBeVisible()
  const before = await page.getByRole('button', { name: /^Odpojit tablet spárovaný / }).count()
  await page
    .getByRole('button', { name: /^Odpojit tablet spárovaný / })
    .first()
    .click()
  const dialog = page.getByRole('dialog', { name: 'Odpojit tablet?' })
  await expect(dialog.getByText(/přestane fungovat a ukáže, že není spárovaný/)).toBeVisible()
  await dialog.getByRole('button', { name: 'Odpojit' }).click()
  await expect(page.getByText('Tablet je odpojený.')).toBeVisible()
  await expect(page.getByRole('button', { name: /^Odpojit tablet spárovaný / })).toHaveCount(before - 1)
  expect(before).toBeGreaterThan(0)
  psql(`UPDATE checkin_kiosk SET revoked_at = now() WHERE id = '${kiosk.id}' AND revoked_at IS NULL`)
})

test('the token works only on its own route and centre, and the route takes nothing else (§2.7, §11.1)', async ({
  request,
}) => {
  const client = await receptionClient(request)
  const { kiosk, token } = await pair(client)
  try {
    await arrange(client, [K.k1])
    const qr = qrOf(K.k1)

    // On a staff route the header is no credential at all.
    const staffRoutes = [
      ['GET', '/reception/check-ins/arrivals'],
      ['POST', '/reception/check-ins/lookup'],
      ['POST', `/reception/bookings/${K.k1}/check-in`],
      ['POST', '/reception/check-in/kiosks'],
      ['GET', '/booking/rules'],
      ['GET', `/customers/${K.k1}/card`],
    ] as const
    for (const [method, path] of staffRoutes) {
      const { url, headers } = hostApi('jih.localhost', path)
      const answer = await request.fetch(url, { method, headers: { ...headers, 'x-kiosk-token': token }, data: {} })
      expect(answer.status(), `${method} ${path}`).toBe(401)
    }

    // Another centre does not know it; a missing or wrong one is the same 401; a bearer is not a token.
    await expectApiError(await selfCheckIn(request, token, qr, 'sever'), 401, 'UNAUTHORIZED')
    await expectApiError(await selfCheckIn(request, null, qr), 401, 'UNAUTHORIZED')
    await expectApiError(await selfCheckIn(request, 'x'.repeat(43), qr), 401, 'UNAUTHORIZED')
    const bearer = await client.send('POST', '/self-check-in', { qr })
    expect(bearer.status()).toBe(401)
    expect(statusOf(K.k1)).toBe('confirmed_paid')

    // No extra fields and no other shape; the answer shows a first name and courts only.
    const extra = await request.post(hostApi('jih.localhost', '/self-check-in').url, {
      headers: { ...hostApi('jih.localhost', '/self-check-in').headers, 'x-kiosk-token': token },
      data: { qr, firstName: 'X' },
    })
    expect(extra.status()).toBe(400)
    const ok = await selfCheckIn(request, token, qr)
    expect(ok.status(), await ok.text()).toBe(200)
    const body = (await ok.json()) as Record<string, unknown>
    expect(Object.keys(body).sort()).toEqual([
      'activityName',
      'endMinute',
      'firstName',
      'outcome',
      'resourceNames',
      'startMinute',
    ])
    expect(ok.headers()['cache-control']).toContain('no-store')
    const again = await selfCheckIn(request, token, qr)
    expect(((await again.json()) as { outcome: string }).outcome).toBe('already_checked_in')
    expect(liveAttendance(K.k1)).toEqual(['self_service'])
  } finally {
    await disconnect(request, kiosk.id)
  }

  // A revoked token answers as an unknown one.
  await expectApiError(await selfCheckIn(request, token, qrOf(K.k2)), 401, 'UNAUTHORIZED')

  // A sever reception cannot revoke a jih tablet.
  const sever = await centreClient(request, SEVER_RECEPTION, 'sever')
  expect((await sever.send('DELETE', `/reception/check-in/kiosks/${kiosk.id}`)).status()).toBe(403)
})

test('reception reads a self check-in as such and can undo it (§2.6, G-K7, G-K15)', async ({ page, request }) => {
  const client = await receptionClient(request)
  const { kiosk, token } = await pair(client)
  try {
    await arrange(client, [K.k1])
    const done = await selfCheckIn(request, token, qrOf(K.k1))
    expect(done.status(), await done.text()).toBe(200)
    await page.goto(centreUrl('jih', `/check-in?booking=${K.k1}`))
    await signInDesk(page, 'test-reception')
    await expect(page.getByText(/^Odbaveno \d+:\d+ · samoobslužně$/)).toBeVisible()
    await page.getByRole('button', { name: 'Vrátit check-in' }).click()
    await page
      .getByRole('dialog', { name: 'Vrátit check-in?' })
      .getByRole('button', { name: 'Vrátit check-in' })
      .click()
    await expect(page.getByText('Check-in vrácen')).toBeVisible()
    expect(statusOf(K.k1)).toBe('confirmed_paid')
    expect(liveAttendance(K.k1)).toEqual([])
    const again = await selfCheckIn(request, token, qrOf(K.k1))
    expect(((await again.json()) as { outcome: string }).outcome).toBe('checked_in')
  } finally {
    await disconnect(request, kiosk.id)
  }
})

test('with self check-in off the menu offers no tablet and pairing is refused; a paired tablet works again when it is back', async ({
  page,
  request,
}) => {
  const client = await receptionClient(request)
  const { kiosk, token } = await pair(client)
  try {
    await arrange(client, [K.k1])
    setRules('jih', 'when_needed', false)
    await expectApiError(await client.send('POST', '/reception/check-in/kiosks', {}), 409, 'SELF_CHECK_IN_OFF')
    await expectApiError(await selfCheckIn(request, token, qrOf(K.k1)), 409, 'SELF_CHECK_IN_OFF')
    await page.goto(centreUrl('jih', '/check-in'))
    await signInDesk(page, 'test-reception')
    await page.getByRole('button', { name: /^Účet:/ }).click()
    await expect(page.getByRole('menuitem', { name: 'Odhlásit se' })).toBeVisible()
    await expect(page.getByRole('menuitem', { name: 'Samoobslužný režim na tomto zařízení' })).toHaveCount(0)

    setRules('jih', 'off', false)
    await expectApiError(await selfCheckIn(request, token, qrOf(K.k1)), 409, 'SELF_CHECK_IN_OFF')
    setRules('jih', 'when_needed', true)
    const back = await selfCheckIn(request, token, qrOf(K.k1))
    expect(back.status(), await back.text()).toBe(200)
  } finally {
    await disconnect(request, kiosk.id)
  }
})

test('the eleventh tablet: the dialog says the limit is reached and the desk stays signed in (G-K12)', async ({
  page,
  request,
}) => {
  const client = await receptionClient(request)
  const made: string[] = []
  try {
    for (;;) {
      const answer = await client.send('POST', '/reception/check-in/kiosks', {})
      if (answer.status() !== 201) {
        await expectApiError(answer, 409, 'KIOSK_LIMIT_REACHED')
        break
      }
      made.push(((await answer.json()) as Paired).kiosk.id)
    }
    await page.goto(centreUrl('jih', '/check-in'))
    await signInDesk(page, 'test-reception')
    await page.getByRole('button', { name: /^Účet:/ }).click()
    await page.getByRole('menuitem', { name: 'Samoobslužný režim na tomto zařízení' }).click()
    const dialog = page.getByRole('dialog', { name: 'Samoobslužný režim' })
    await dialog.getByRole('button', { name: 'Přepnout tablet' }).click()
    await expect(dialog.getByText(/10/)).toBeVisible()
    expect(page.url()).toContain('/check-in')
    expect(await page.evaluate((key) => localStorage.getItem(key), TOKEN_KEY)).toBeNull()
  } finally {
    for (const id of made) await disconnect(request, id)
  }
})
