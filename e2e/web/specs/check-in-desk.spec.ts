import { expect } from '@playwright/test'

import {
  arrange,
  browserWithCode,
  cameraPage,
  K,
  liveAttendance,
  odbavit,
  openCheckIn,
  paste,
  qrOf,
  receptionClient,
  reseedCheckIn,
  resultFor,
  searchBox,
  signInDesk,
  statusOf,
  test,
  THROWAWAY,
  THROWAWAY_ONLY,
  watchRequests,
  wedge,
} from '../support/check-in.ts'
import { centreUrl } from '../support/stack.ts'

// The desk's scanner screen (CHK-2, screen-reception-check-in, G-K1, G-K3, G-K8, G-K10): the camera with a fake video, a
// keyboard-wedge scanner and a pasted code go straight to the lookup; names keep searching; a code held up does nothing
// twice; under a dialog or the phone's sheet a code acts on nothing.

test.skip(!THROWAWAY, THROWAWAY_ONLY)

test.afterAll(() => {
  reseedCheckIn()
})

test('the camera reads a real code: the result, "Odbavit", attendance, and no code in a URL (CHK-2)', async ({
  request,
}) => {
  const client = await receptionClient(request)
  await arrange(client, [K.k1])
  const qr = qrOf(K.k1)
  const browser = await browserWithCode(qr)
  try {
    const page = await cameraPage(browser)
    const seen = watchRequests(page)
    await page.goto(centreUrl('jih', '/check-in'))
    await signInDesk(page, 'test-reception')
    await expect(resultFor(page, 'Jana Nováková')).toBeAttached({ timeout: 20_000 })
    await expect(page.getByText('Kód načten').first()).toBeVisible()
    await expect(page.getByText('Není co řešit')).toBeVisible()
    await odbavit(page).click()
    await expect(page.getByText(/^Odbaveno \d/)).toBeVisible()
    await expect.poll(() => statusOf(K.k1)).toBe('checked_in')
    expect(liveAttendance(K.k1)).toEqual(['desk_scan'])
    expect(page.url()).not.toContain(qr)
    expect(seen.urls.filter((url) => url.includes(qr))).toEqual([])

    // The same code stays in front of the camera: after the 3 s it reads again, and nothing changes or flashes.
    const before = seen.lookup
    await expect.poll(() => seen.lookup, { timeout: 12_000 }).toBeGreaterThan(before)
    await expect(page.getByText(/^Odbaveno \d/)).toBeVisible()
    expect(seen.checkIn).toBe(1)
    await expect(page.getByRole('alert')).toHaveCount(0)
  } finally {
    await browser.close()
  }
})

test('the camera reads a code shown light on dark, as a phone in dark mode may show it', async ({ request }) => {
  const client = await receptionClient(request)
  await arrange(client, [K.k1])
  const browser = await browserWithCode(qrOf(K.k1), { inverted: true })
  try {
    const page = await cameraPage(browser)
    await page.goto(centreUrl('jih', '/check-in'))
    await signInDesk(page, 'test-reception')
    await expect(resultFor(page, 'Jana Nováková')).toBeAttached({ timeout: 20_000 })
  } finally {
    await browser.close()
  }
})

test('a wedge burst with Enter opens the code wherever the focus is, and its Enter presses nothing', async ({
  page,
  request,
}) => {
  const client = await receptionClient(request)
  await arrange(client, [K.k2, K.k3])
  await openCheckIn(page)
  const seen = watchRequests(page)

  await wedge(page, qrOf(K.k3))
  await expect(resultFor(page, 'Filip Novotný')).toBeAttached()
  await expect(page.getByText('Kód načten').first()).toBeVisible()
  expect(seen.lookup).toBe(1)
  expect(seen.search).toBe(0)

  // The focus on "Odbavit" of the booking open now: the next scan's Enter must not check that booking in.
  await odbavit(page).focus()
  await wedge(page, qrOf(K.k2))
  await expect(resultFor(page, 'Vojtěch Beneš')).toBeAttached()
  expect(seen.lookup).toBe(2)
  expect(seen.checkIn).toBe(0)
  expect(statusOf(K.k3)).toBe('confirmed_unpaid')

  // From the search field: the code's characters leave the field, which keeps the focus.
  await searchBox(page).click()
  await wedge(page, qrOf(K.k3))
  await expect(resultFor(page, 'Filip Novotný')).toBeAttached()
  await expect(searchBox(page)).toHaveValue('')
  await expect(searchBox(page)).toBeFocused()
  expect(seen.search).toBe(0)
})

test('a burst with no Enter opens the code too', async ({ page, request }) => {
  const client = await receptionClient(request)
  await arrange(client, [K.k3])
  await openCheckIn(page)
  const seen = watchRequests(page)
  await wedge(page, qrOf(K.k3), { enter: false })
  await expect(resultFor(page, 'Filip Novotný')).toBeAttached()
  await expect(page.getByText('Kód načten').first()).toBeVisible()
  expect(seen.lookup).toBe(1)
  expect(seen.search).toBe(0)
})

test('a pasted code opens at once and stays out of the field', async ({ page, request }) => {
  const client = await receptionClient(request)
  await arrange(client, [K.k3])
  await openCheckIn(page)
  const seen = watchRequests(page)
  await searchBox(page).click()
  await paste(page, qrOf(K.k3))
  await expect(resultFor(page, 'Filip Novotný')).toBeAttached()
  await expect(page.getByText('Kód načten').first()).toBeVisible()
  await expect(searchBox(page)).toHaveValue('')
  expect(seen.lookup).toBe(1)
  expect(seen.search).toBe(0)
})

test('a name typed by a person still searches and never looks a code up', async ({ page, request }) => {
  const client = await receptionClient(request)
  await arrange(client, [K.k3])
  await openCheckIn(page)
  const seen = watchRequests(page)
  await searchBox(page).click()
  await page.keyboard.type('Filip', { delay: 70 })
  await expect(page.getByRole('option').filter({ hasText: 'Filip Novotný' }).first()).toBeVisible()
  expect(seen.search).toBeGreaterThan(0)
  await page.keyboard.press('Enter')
  expect(seen.lookup).toBe(0)
})

test('the same code within 3 s is ignored, and after them re-reads without a write or an error', async ({
  page,
  request,
}) => {
  const client = await receptionClient(request)
  await arrange(client, [K.k3])
  await openCheckIn(page)
  const seen = watchRequests(page)
  const code = qrOf(K.k3)
  await wedge(page, code)
  await expect(resultFor(page, 'Filip Novotný')).toBeAttached()
  expect(seen.lookup).toBe(1)
  await wedge(page, code)
  await page.waitForTimeout(500)
  expect(seen.lookup).toBe(1)
  await page.waitForTimeout(3100)
  await wedge(page, code)
  await expect.poll(() => seen.lookup).toBe(2)
  expect(seen.checkIn).toBe(0)
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('a code of another centre says so (XC-3)', async ({ page, request }) => {
  const client = await receptionClient(request)
  await arrange(client, [K.k3])
  await openCheckIn(page)
  const seen = watchRequests(page)
  await wedge(page, qrOf(K.s1))
  await expect(page.getByText('Kód nepatří k rezervaci tohoto centra')).toBeVisible()
  expect(seen.lookup).toBe(1)
})

test('under a dialog a code acts on nothing and its Enter confirms nothing', async ({ page, request }) => {
  const client = await receptionClient(request)
  await arrange(client, [K.k2, K.k3])
  await openCheckIn(page)
  await wedge(page, qrOf(K.k2))
  await page.getByRole('button', { name: 'Status už neplatí' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  const seen = watchRequests(page)
  await wedge(page, qrOf(K.k3))
  await page.waitForTimeout(500)
  await expect(dialog).toBeVisible()
  expect(seen.lookup).toBe(0)
  expect(seen.bodies).toEqual([])
  await dialog.getByRole('button', { name: 'Zrušit' }).click()
  await expect(dialog).toBeHidden()
  await expect(resultFor(page, 'Vojtěch Beneš')).toBeAttached()
})

test('under the phone sheet a code acts on nothing', async ({ page, request }) => {
  const client = await receptionClient(request)
  await arrange(client, [K.k2, K.k3])
  await page.setViewportSize({ width: 375, height: 812 })
  await openCheckIn(page)
  await wedge(page, qrOf(K.k2))
  const sheet = page.getByRole('dialog')
  await expect(sheet.getByText('Vojtěch Beneš').first()).toBeVisible()
  const seen = watchRequests(page)
  await wedge(page, qrOf(K.k3))
  await page.waitForTimeout(500)
  expect(seen.lookup).toBe(0)
  await expect(sheet.getByText('Vojtěch Beneš').first()).toBeVisible()
})

test('a code typed by hand counts with its Enter; the search ran meanwhile and is left clean', async ({
  page,
  request,
}) => {
  const client = await receptionClient(request)
  await arrange(client, [K.k3])
  await openCheckIn(page)
  const seen = watchRequests(page)
  await searchBox(page).click()
  await page.keyboard.type(qrOf(K.k3), { delay: 120 })
  expect(seen.lookup).toBe(0)
  await page.keyboard.press('Enter')
  await expect(resultFor(page, 'Filip Novotný')).toBeAttached()
  await expect(page.getByText('Kód načten').first()).toBeVisible()
  expect(seen.lookup).toBe(1)
  await expect(searchBox(page)).toHaveValue('')
})

test('a late Enter from a scanner still belongs to the scan and presses no row', async ({ page, request }) => {
  const client = await receptionClient(request)
  await arrange(client, [K.k1, K.k3])
  await openCheckIn(page)
  const seen = watchRequests(page)
  await page.getByRole('button', { name: /Jana Nováková/ }).focus()
  await wedge(page, qrOf(K.k3), { enter: false })
  // Inside the scanner's 500 ms: the burst's own 100 ms of silence, then a pause before its Enter.
  await page.waitForTimeout(250)
  await page.keyboard.press('Enter')
  await page.waitForTimeout(400)
  expect(seen.lookup).toBe(1)
  await expect(page.getByRole('button', { name: /Filip Novotný/ })).toHaveAttribute('aria-current', 'true')
})

test('a scan over an open name list opens the code and picks no name', async ({ page, request }) => {
  const client = await receptionClient(request)
  await arrange(client, [K.k3])
  await openCheckIn(page)
  await searchBox(page).click()
  await page.keyboard.type('Novák', { delay: 70 })
  await expect(page.getByRole('option').first()).toBeVisible()
  await page.keyboard.press('ArrowDown')
  await page.waitForTimeout(150)
  await wedge(page, qrOf(K.k3))
  await expect(resultFor(page, 'Filip Novotný')).toBeAttached()
  await expect(page.getByRole('button', { name: /^Zrušit výběr/ })).toHaveCount(0)
  await expect(page.getByRole('option')).toHaveCount(0)
})

test('under the calendar popup of a dialog a code acts on nothing either', async ({ page, request }) => {
  const client = await receptionClient(request)
  await arrange(client, [K.k2, K.k3])
  await openCheckIn(page)
  await wedge(page, qrOf(K.k2))
  await page.getByRole('button', { name: 'Ověřit: Studenti' }).click()
  const dialog = page.getByRole('dialog', { name: 'Ověřit: Studenti' })
  await dialog.getByRole('button', { name: /^Doklad platí do:/ }).click()
  const popup = page.getByRole('dialog', { name: 'Doklad platí do' })
  await expect(popup).toBeVisible()
  const seen = watchRequests(page)
  await wedge(page, qrOf(K.k3))
  await page.waitForTimeout(500)
  expect(seen.lookup).toBe(0)
  await expect(popup).toBeVisible()
  // The popup hides the dialog from the accessibility tree while it is open, and its Enter picked no day.
  await page.keyboard.press('Escape')
  await expect(popup).toHaveCount(0)
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Uložit ověření' })).toBeDisabled()
})

test('an odd or foreign ?booking= in the address answers calmly', async ({ page, request }) => {
  const client = await receptionClient(request)
  await arrange(client, [K.k3])
  await openCheckIn(page)
  const seen = watchRequests(page)
  await page.goto(centreUrl('jih', `/check-in?booking=${K.s1}`))
  await expect(page.getByText('Naskenujte kód nebo vyberte rezervaci')).toBeVisible()
  await expect(page.getByRole('button', { name: /Filip Novotný/ }).first()).toBeVisible()
  await page.goto(centreUrl('jih', '/check-in?booking=not-an-id'))
  await expect(searchBox(page)).toBeVisible()
  await expect(page.getByText('Naskenujte kód nebo vyberte rezervaci')).toBeVisible()
  expect(seen.urls.filter((url) => url.includes('undefined'))).toEqual([])
})

test('a slow answer never brings back a booking the desk has moved on from (T8)', async ({ page, request }) => {
  const client = await receptionClient(request)
  await arrange(client, [K.k2, K.k3])
  await openCheckIn(page)
  const slow = qrOf(K.k3)
  await page.route('**/api/reception/check-ins/lookup', async (route) => {
    if (route.request().postData()?.includes(slow)) await new Promise((resolve) => setTimeout(resolve, 1500))
    await route.fallback()
  })
  await wedge(page, slow)
  await wedge(page, qrOf(K.k2))
  await expect(page.getByRole('button', { name: 'Ověřit: Studenti' })).toBeVisible()
  await page.waitForTimeout(2000)
  await expect(page.getByRole('button', { name: 'Ověřit: Studenti' })).toBeVisible()
  await expect(page.getByRole('button', { name: /Vojtěch Beneš/ })).toHaveAttribute('aria-current', 'true')
})

test('a double tap on "Odbavit" checks in once and says "Odbaveno"', async ({ page, request }) => {
  const client = await receptionClient(request)
  await arrange(client, [K.k3])
  await openCheckIn(page)
  const seen = watchRequests(page)
  await wedge(page, qrOf(K.k3))
  await odbavit(page).dblclick()
  await expect.poll(() => statusOf(K.k3)).toBe('checked_in')
  await expect(page.getByText(/^(Už o|O)dbaveno \d/)).toBeVisible()
  expect(seen.checkIn).toBe(1)
  await expect(page.getByText(/Rezervace se mezitím změnila/)).toHaveCount(0)
})

test('a person may press Enter on "Odbavit" (NFR-5)', async ({ page, request }) => {
  const client = await receptionClient(request)
  await arrange(client, [K.k1])
  await openCheckIn(page)
  await wedge(page, qrOf(K.k1))
  await expect(resultFor(page, 'Jana Nováková')).toBeAttached()
  await odbavit(page).focus()
  await page.waitForTimeout(600)
  await page.keyboard.press('Enter')
  await expect.poll(() => statusOf(K.k1)).toBe('checked_in')
})

test('a scanner set to a US layout on a Czech keyboard still reads as a code (the physical keys)', async ({
  page,
  request,
}) => {
  const client = await receptionClient(request)
  await arrange(client, [K.k3])
  await openCheckIn(page)
  const seen = watchRequests(page)
  await page.evaluate((code) => {
    const czechDigits = 'é+ěščřžýáí'
    const swap: Record<string, string> = { y: 'z', z: 'y', Y: 'Z', Z: 'Y' }
    const press = (key: string, physical: string, shiftKey: boolean) => {
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key, code: physical, shiftKey, bubbles: true, cancelable: true }),
      )
    }
    for (const char of code) {
      if (char >= '0' && char <= '9') press(czechDigits.charAt(Number(char)), `Digit${char}`, false)
      else if (char === '-') press('=', 'Minus', false)
      else if (char === '_') press('%', 'Minus', true)
      else press(swap[char] ?? char, `Key${char.toUpperCase()}`, char !== char.toLowerCase())
    }
    press('Enter', 'Enter', false)
  }, qrOf(K.k3))
  await expect(resultFor(page, 'Filip Novotný')).toBeAttached()
  await expect(page.getByText('Kód načten').first()).toBeVisible()
  expect(seen.lookup).toBe(1)
})
