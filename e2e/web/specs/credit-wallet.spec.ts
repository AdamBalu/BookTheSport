import { expect, type Page, test } from '@playwright/test'

import { signInCustomerAt } from '../support/booking.ts'
import { centreClient } from '../support/catalogue.ts'
import { centreUrl } from '../support/stack.ts'

// The customer's wallet and the top-up's return (credit design §11, G-KC1, G-KC2, G-KC4), on the seeded figures. The
// money moves on the running stack, so it asserts what changed from what the api said first. A stack whose
// test-customer-debt has already spent the seeded credit skips that case: reseed it.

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

// What the theme says the color is, through the custom property it must come from.
const usesToken = (page: Page, selector: string, property: 'color' | 'backgroundColor', token: string) =>
  page
    .locator(selector)
    .first()
    .evaluate(
      (element, { property, token }) => {
        const probe = document.createElement('span')
        probe.style.setProperty(property === 'color' ? 'color' : 'background-color', `var(${token})`)
        element.parentElement?.append(probe)
        const expected = getComputedStyle(probe)[property]
        probe.remove()
        return getComputedStyle(element)[property] === expected
      },
      { property, token },
    )

test.describe('the wallet', () => {
  test('shows the balance, the amounts and the rows, in the drawn layout', async ({ page, request }) => {
    const { balanceMinor } = await walletOf(request, 'test-customer')
    await page.setViewportSize({ width: 375, height: 800 })
    await signInCustomerAt(page, 'test-customer', centreUrl('jih', WALLET))
    await expect(page.getByRole('heading', { name: 'Kredit', exact: true })).toBeVisible()
    await expect(money(page, balanceMinor).first()).toBeVisible()
    await expect(page.getByRole('group', { name: 'Dobít' }).getByRole('button')).toHaveCount(4)
    await expect(page.getByRole('button', { name: /2\s000\sKč/ }).first()).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByText(/^Od 100\sKč do 20\s000\sKč$/)).toBeVisible()
    await expect(page.getByText(/^Kredit propadne 12 měsíců po vaší poslední návštěvě/)).toContainText(
      'Kredit lze použít jen na služby centra.',
    )
    await expect(page.getByText('na zabezpečené stránce platební brány')).toBeVisible()
    await expect(page.getByText('Dobití · Google Pay').first()).toBeVisible()
    await expect(
      page.getByRole('navigation', { name: 'Hlavní navigace' }).last().getByRole('link', { name: 'Kredit' }),
    ).toBeVisible()

    const chip = await page.getByRole('group', { name: 'Dobít' }).getByRole('button').first().boundingBox()
    expect(chip?.height).toBeGreaterThanOrEqual(44)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme })
      expect(await usesToken(page, 'button:has-text("Dobít")', 'backgroundColor', '--mui-palette-primary-main')).toBe(
        true,
      )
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
    const before = await walletOf(request, 'test-customer-debt')
    test.skip(before.availableMinor === 0 || before.debtMinor === 0, 'the seeded credit is spent: reseed the stack')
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
