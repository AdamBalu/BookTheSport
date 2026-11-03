import { expect, type Locator, type Page, test } from '@playwright/test'

import { signInCustomerAt } from '../support/booking.ts'
import { centreClient } from '../support/catalogue.ts'
import { usesToken } from '../support/css-token.ts'
import { reseed } from '../support/customers.ts'
import { mailsTo } from '../support/mailpit.ts'
import { sendMail } from '../support/notifications.ts'
import { paymentsWork } from '../support/payments.ts'
import { centreUrl } from '../support/stack.ts'

// The customer's wallet and the top-up's return (credit design §11, G-KC1, G-KC2, G-KC4), on the seeded figures. The
// money moves on the running stack, so it asserts what changed from what the api said first.

const WALLET = '/credit'
const customer = { staff: false }

const figure = (minor: number) =>
  new RegExp(`^${new Intl.NumberFormat('cs-CZ').format(minor / 100).replace(/\s/g, '\\s')}\\sKč$`)

const money = (page: Page, minor: number) => page.getByText(figure(minor), { exact: true })

const walletOf = async (request: Parameters<typeof centreClient>[0], user: string, centre = 'jih') => {
  const client = await centreClient(request, user, centre, customer)
  return (await (await client.send('GET', '/me/wallet')).json()) as {
    balanceMinor: number
    availableMinor: number
    debtMinor: number
  }
}

// The list is paged, newest first, and other specs on this database add rows above the older ones.
const moreUntilShown = (page: Page, row: Locator) =>
  expect(async () => {
    if (await row.isVisible()) return
    const more = page.getByRole('button', { name: 'Načíst další' })
    if (await more.isVisible()) await more.click()
    throw new Error('the row is not on the pages read so far')
  }).toPass({ timeout: 30_000 })

test.describe('the wallet', () => {
  test('shows the balance, the amounts and the rows, in the drawn layout', async ({ page, request }) => {
    const { balanceMinor } = await walletOf(request, 'test-customer')
    await page.setViewportSize({ width: 375, height: 800 })
    await signInCustomerAt(page, 'test-customer', centreUrl('jih', WALLET))
    await expect(page.getByRole('heading', { name: 'Kredit', exact: true })).toBeVisible()
    await expect(money(page, balanceMinor).locator('visible=true').first()).toBeVisible()
    await expect(page.getByRole('group', { name: 'Dobít' }).getByRole('button')).toHaveCount(4)
    await expect(page.getByRole('button', { name: /2\s000\sKč/ }).first()).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByText(/^Od 100\sKč do 20\s000\sKč$/)).toBeVisible()
    await expect(page.getByText(/^Kredit propadne 12 měsíců po vaší poslední návštěvě/)).toContainText(
      'Kredit lze použít jen na služby centra.',
    )
    await expect(page.getByText('na zabezpečené stránce platební brány')).toBeVisible()
    await moreUntilShown(page, page.getByText('Dobití · Google Pay').first())
    await expect(
      page.getByRole('navigation', { name: 'Hlavní navigace' }).last().getByRole('link', { name: 'Kredit' }),
    ).toBeVisible()

    const chip = await page.getByRole('group', { name: 'Dobít' }).getByRole('button').first().boundingBox()
    expect(chip?.height).toBeGreaterThanOrEqual(44)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme })
      // The button's own background-color transition takes 0.3 s after a scheme change: read it once settled.
      await expect
        .poll(() => usesToken(page, 'button[aria-label^="Dobít"]', 'backgroundColor', '--mui-palette-primary-main'))
        .toBe(true)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    }
  })

  test('tops up 750 on the gateway: the server says done, and the row appears', async ({ page, request }) => {
    test.skip(!process.env.E2E_FAKE_COMGATE_URL, 'needs the stack to run the Comgate simulator')
    const before = await walletOf(request, 'test-customer')
    await signInCustomerAt(page, 'test-customer', centreUrl('jih', WALLET))
    await page.getByLabel('Jiná částka').fill('750')
    await expect(page.getByText(figure(75000)).first()).toBeVisible()
    await page
      .getByRole('button', { name: /^Dobít/ })
      .last()
      .click()
    await page.getByRole('button', { name: 'Zaplatit', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Kredit je dobitý' })).toBeVisible()
    await expect(money(page, before.balanceMinor + 75000).first()).toBeVisible()
    await page.getByRole('link', { name: 'Zpět na kredit' }).click()
    await expect(page.getByText(/^\+750\sKč$/).first()).toBeVisible()
    expect((await walletOf(request, 'test-customer')).balanceMinor).toBe(before.balanceMinor + 75000)
  })

  test('the phone: one slim row, the note above it, and the last entry clear of it', async ({ page }) => {
    await signInCustomerAt(page, 'test-customer', centreUrl('jih', WALLET))
    for (const [width, height] of [
      [375, 812],
      [412, 915],
    ] as const) {
      await page.setViewportSize({ width, height })
      await page.evaluate(() => {
        window.scrollTo(0, 0)
      })
      const pay = page.getByRole('button', { name: /^Dobít/ }).last()
      await expect(pay).toBeVisible()
      await expect(pay).toHaveText(/^(Google Pay|Apple Pay|Dobít)$/)
      expect((await pay.boundingBox())?.height).toBeGreaterThanOrEqual(44)
      const dock = pay.locator('xpath=../..')
      await expect.poll(async () => (await dock.boundingBox())?.height).toBeLessThanOrEqual(64)
      await expect(page.getByText('Zaplatíte na zabezpečené stránce platební brány.')).toBeVisible()
      await page.evaluate(() => {
        window.scrollTo(0, document.documentElement.scrollHeight)
      })
      await expect
        .poll(() =>
          dock.evaluate(
            (row) =>
              (row.previousElementSibling?.getBoundingClientRect().bottom ?? 0) <= row.getBoundingClientRect().top,
          ),
        )
        .toBe(true)
    }
  })

  test('the phone: with no amount the row goes to the field', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await signInCustomerAt(page, 'test-customer', centreUrl('jih', WALLET))
    const field = page.getByLabel('Jiná částka')
    await field.fill('7')
    await page.getByRole('button', { name: 'Dobít', exact: true }).last().focus()
    await page.getByRole('button', { name: 'Dobít', exact: true }).last().click()
    await expect(field).toBeFocused()
    await field.fill('750')
    await expect(page.getByRole('button', { name: /^Dobít přes|^Dobít 750/ })).toBeVisible()
  })

  // A fresh seed holds fewer than 10 rows, so there the button never shows; after the money specs it pages.
  test('the history reads 10 rows a page: "Načíst další" asks the next 10 and goes once the last page is in', async ({
    page,
    request,
  }) => {
    const client = await centreClient(request, 'test-customer', 'jih', customer)
    const first = await client.json<{ pageCount: number; data: unknown[] }>(
      'GET',
      '/me/wallet/entries?pageSize=10&pageNumber=0',
      200,
    )
    expect(first.data.length).toBe(first.pageCount > 1 ? 10 : first.data.length)
    expect(first.data.length).toBeLessThanOrEqual(10)
    const asked: string[] = []
    page.on('request', (req) => {
      const url = new URL(req.url())
      if (url.pathname.endsWith('/me/wallet/entries')) asked.push(url.search)
    })
    await signInCustomerAt(page, 'test-customer', centreUrl('jih', WALLET))
    const more = page.getByRole('button', { name: 'Načíst další' })
    await expect(page.getByRole('heading', { name: 'Kredit', exact: true })).toBeVisible()
    await expect.poll(() => asked).toEqual(['?pageSize=10&pageNumber=0'])
    await expect(more).toHaveCount(first.pageCount > 1 ? 1 : 0)
    for (let next = 1; next < first.pageCount; next += 1) {
      await more.click()
      await expect.poll(() => asked.at(-1)).toBe(`?pageSize=10&pageNumber=${String(next)}`)
    }
    await expect(more).toHaveCount(0)
    expect(asked).toHaveLength(Math.max(first.pageCount, 1))
  })

  test('the phone: the row steps away down the entries and comes back, and nothing moves', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 420 })
    await signInCustomerAt(page, 'test-customer', centreUrl('jih', WALLET))
    const pay = page.getByRole('button', { name: /^Dobít/ }).last()
    await expect(pay).toBeVisible()
    const dock = pay.locator('xpath=../..')
    const height = await page.evaluate(() => document.documentElement.scrollHeight)
    const end = height - 420
    await page.mouse.move(180, 200)
    const down = Math.min(end - 40, 620)
    await page.mouse.wheel(0, down)
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(down - 20)
    await page.mouse.wheel(0, 20)
    await expect(dock).toHaveCSS('opacity', '0')
    expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBe(height)
    await page.mouse.wheel(0, -60)
    await expect(dock).toHaveCSS('opacity', '1')
    expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBe(height)
  })

  test('the moment: never while waiting, once when the money is here, from the real figure', async ({
    page,
    request,
  }) => {
    test.setTimeout(180_000)
    test.skip(!process.env.E2E_FAKE_COMGATE_URL, 'needs the stack to run the Comgate simulator')
    const before = await walletOf(request, 'test-customer')
    await page.addInitScript(() => {
      const seen: string[] = []
      const read = () => {
        const figure = document.querySelector('main section p:nth-of-type(2)')?.textContent
        if (figure && seen.at(-1) !== figure) seen.push(figure)
        requestAnimationFrame(read)
      }
      requestAnimationFrame(read)
      Object.assign(window, { seenFigures: seen })
    })
    const api = await centreClient(request, 'test-customer', 'jih', customer)
    await page.setViewportSize({ width: 375, height: 812 })
    await signInCustomerAt(page, 'test-customer', centreUrl('jih', WALLET))
    await page.route('**/me/payments/*/refresh', async (route) => {
      const paymentId = /payments\/([^/]+)\/refresh/.exec(route.request().url())?.[1] ?? ''
      const shown = await api.json<object>('GET', `/me/payments/${paymentId}`, 200)
      const origin = route.request().headers().origin
      await route.fulfill({
        headers: origin ? { 'access-control-allow-origin': origin, 'access-control-allow-credentials': 'true' } : {},
        json: { ...shown, outcome: 'pending', status: 'pending' },
      })
    })
    await page.getByLabel('Jiná částka').fill('500')
    await page
      .getByRole('button', { name: /^Dobít/ })
      .last()
      .click()
    await page.getByRole('button', { name: 'Zaplatit', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Čekáme na potvrzení platby' })).toBeVisible()
    await page.waitForTimeout(3500)
    await expect(page.getByTestId('top-up-mark')).toHaveCount(0)
    await expect(page.getByRole('heading', { name: 'Kredit je dobitý' })).toHaveCount(0)

    await page.unroute('**/me/payments/*/refresh')
    await expect(page.getByTestId('top-up-mark')).toHaveAttribute('data-moment', 'play')
    const newBalance = before.balanceMinor + 50000
    await expect(page.getByRole('status')).toContainText('Nový zůstatek')
    await expect(page.getByText(/^\+500\sKč$/)).toBeVisible()
    await expect(page.getByRole('link', { name: 'Zpět na kredit' })).toBeVisible()
    await expect(money(page, newBalance).locator('visible=true').first()).toBeVisible()
    const seen = await page.evaluate(() => (window as unknown as { seenFigures: string[] }).seenFigures)
    const minor = seen.map((text) => Number(text.replace(/\D/g, '')) * 100)
    expect(minor[0]).toBe(before.balanceMinor)
    expect(minor.at(-1)).toBe(newBalance)
    expect(minor.length).toBeGreaterThan(5)
    expect([...minor].sort((a, b) => a - b)).toEqual(minor)
    await expect(page.getByRole('button', { name: /^(Doklad |TEST-)/ })).toHaveCount(0)

    await page.reload()
    await expect(page.getByRole('heading', { name: 'Kredit je dobitý' })).toBeVisible()
    await expect(page.getByTestId('top-up-mark')).toHaveAttribute('data-moment', 'still')
    await expect(money(page, newBalance).locator('visible=true').first()).toBeVisible()

    // The document's two homes: "Moje platby", and the mail with the same number.
    const paymentId = /payment\/return\/([^/?#]+)/.exec(page.url())?.[1] ?? ''
    paymentsWork()
    const { documents } = await api.json<{ documents: { number: string; kind: string }[] }>(
      'GET',
      `/me/payments/${paymentId}`,
      200,
    )
    const number = documents.find(({ kind }) => kind === 'receipt')?.number ?? ''
    expect(number).not.toBe('')
    await page.goto(centreUrl('jih', '/profile/payments'))
    await expect(page.getByRole('button', { name: number })).toBeVisible()
    await expect
      .poll(
        async () => {
          await sendMail()
          const mails = await mailsTo(request, 'test-customer@example.com')
          return mails.some(({ Subject }) => Subject === `Doklad o platbě ${number}`)
        },
        { timeout: 60_000 },
      )
      .toBe(true)
  })

  test('the moment: reduced motion has the finished state at once, on one axis at every width', async ({
    page,
    request,
  }) => {
    test.skip(!process.env.E2E_FAKE_COMGATE_URL, 'needs the stack to run the Comgate simulator')
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const before = await walletOf(request, 'test-customer')
    await signInCustomerAt(page, 'test-customer', centreUrl('jih', WALLET))
    await page.getByLabel('Jiná částka').fill('100')
    await page
      .getByRole('button', { name: /^Dobít/ })
      .last()
      .click()
    await page.getByRole('button', { name: 'Zaplatit', exact: true }).click()
    await expect(page.getByTestId('top-up-mark')).toHaveAttribute('data-moment', 'still')
    await expect(
      money(page, before.balanceMinor + 10000)
        .locator('visible=true')
        .first(),
    ).toBeVisible()
    for (const width of [375, 412, 1280, 2560]) {
      await page.setViewportSize({ width, height: 800 })
      const back = await page.getByRole('link', { name: 'Zpět na kredit' }).boundingBox()
      const mark = await page.getByTestId('top-up-mark').boundingBox()
      if (!back || !mark) throw new Error('Nothing to measure')
      expect(Math.abs(back.x + back.width / 2 - (mark.x + mark.width / 2))).toBeLessThanOrEqual(1)
      expect(Math.abs(back.x + back.width / 2 - width / 2)).toBeLessThanOrEqual(1)
      expect(back.width).toBeLessThanOrEqual(420)
    }
  })

  test('cancelled at the gateway: nothing is posted, whatever the URL says', async ({ page, request }) => {
    test.skip(!process.env.E2E_FAKE_COMGATE_URL, 'needs the stack to run the Comgate simulator')
    const before = await walletOf(request, 'test-customer')
    await signInCustomerAt(page, 'test-customer', centreUrl('jih', WALLET))
    await page
      .getByRole('button', { name: /^Dobít/ })
      .last()
      .click()
    await page.getByRole('button', { name: 'Zrušit', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Platba je zrušená' })).toBeVisible()
    await expect(page.getByText('Kredit jsme nedobili. Můžete to zkusit znovu.')).toBeVisible()
    await expect(page.getByRole('link', { name: 'Zpět na kredit' })).toBeVisible()
    expect((await walletOf(request, 'test-customer')).balanceMinor).toBe(before.balanceMinor)
  })

  test('with no gateway the amounts are to read and it says reception', async ({ page }) => {
    await signInCustomerAt(page, 'test-customer', centreUrl('sever', WALLET))
    await expect(
      page.getByText(/^(Dobít kredit můžete na recepci|You can top up your credit at reception)\.$/),
    ).toBeVisible()
    await expect(page.getByText(/^(10\s€|€10)$/)).toBeVisible()
    await expect(page.getByRole('group')).toHaveCount(0)
    await expect(page.getByText('na zabezpečené stránce platební brány')).toHaveCount(0)
  })

  test('a debt comes first, and credit pays what it can on a tap', async ({ page, request }) => {
    // credit-checkout spends the same seeded credit on this shard: this case brings it back rather than skip.
    const seeded = await walletOf(request, 'test-customer-debt')
    if (seeded.availableMinor === 0 || seeded.debtMinor === 0) reseed()
    const before = await walletOf(request, 'test-customer-debt')
    expect(before.availableMinor).toBeGreaterThan(0)
    expect(before.debtMinor).toBeGreaterThan(0)
    const draw = Math.min(before.availableMinor, before.debtMinor)
    await signInCustomerAt(page, 'test-customer-debt', centreUrl('jih', WALLET))
    await expect(page.getByText(/^Dlužíte .* Online rezervovat můžete po zaplacení\.$/)).toBeVisible()
    await expect(page.getByRole('group', { name: 'Dobít' })).toHaveCount(0)
    await expect(page.getByText(/ · nezaplaceno$/).first()).toBeVisible()
    await page.getByRole('button', { name: /^Zaplatit z kreditu/ }).click()
    await expect(page.getByText(/^Z kreditu jsme zaplatili/)).toBeVisible()
    await expect
      .poll(async () => (await walletOf(request, 'test-customer-debt')).debtMinor)
      .toBe(before.debtMinor - draw)
    await expect(page.getByText(/^Poplatek · /).first()).toBeVisible()
    await expect(page.getByRole('button', { name: /^Zaplatit z kreditu/ })).toHaveCount(0)
  })
})
