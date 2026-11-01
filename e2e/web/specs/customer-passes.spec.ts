import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

import { expect, type Page, test } from '@playwright/test'

import { signInCustomerAt } from '../support/booking.ts'
import { centreClient, QE_PREFIX } from '../support/catalogue.ts'
import { usesToken } from '../support/css-token.ts'
import { stackEnv } from '../support/payments.ts'
import { GROUPS_PATH, validity } from '../support/pricing.ts'
import { centreUrl } from '../support/stack.ts'

// The customer's passes and a product's checkout (passes design §13, G-V5, G-V6, G-V7), on the seeded figures. Money moves
// on the running stack, so what is bought is asserted against what the api said first; the gateway's cases need the
// simulator. Reseed takes back everything bought here.

const PASSES = '/credit/passes'
const customer = { staff: false }
const MIX_8 = 'ab100000-0000-4000-8000-000000000001'

const holdingsOf = async (request: Parameters<typeof centreClient>[0], user: string) => {
  const client = await centreClient(request, user, 'jih', customer)
  return (await (await client.send('GET', '/me/holdings')).json()) as {
    passes: { name: string; state: string }[]
    vouchers: { name: string; state: string; hasPdf: boolean }[]
  }
}

const count = (rows: readonly { name: string; state: string }[], name: string) =>
  rows.filter((row) => row.name === name && row.state === 'usable').length

const openPasses = async (page: Page, user: string, width = 375) => {
  await page.setViewportSize({ width, height: 800 })
  await signInCustomerAt(page, user, centreUrl('jih', PASSES))
  await expect(page.getByRole('heading', { name: 'Permanentky', exact: true })).toBeVisible()
}

const tab = (page: Page, name: string) =>
  page.getByRole('navigation', { name: 'Kredit' }).getByRole('link', { name, exact: true })

const buyRow = (page: Page, name: string) => page.getByRole('link', { name: new RegExp(`^${name}`) }).first()

test.describe('what the customer holds', () => {
  test('the seeded pass and voucher, what has ended, and what can be bought, phone', async ({ page }) => {
    await openPasses(page, 'test-customer')
    await expect(tab(page, 'Kredit')).toBeVisible()
    await expect(tab(page, 'Permanentky')).toHaveAttribute('aria-current', 'page')

    const mix = page.getByRole('progressbar', { name: 'Squash' }).first()
    await expect(mix).toHaveAttribute('aria-valuenow', '3')
    await expect(mix).toHaveAttribute('aria-valuemax', '5')
    await expect(page.getByRole('progressbar', { name: 'Sauna' }).first()).toBeVisible()
    expect(await usesToken(page, '[role="progressbar"] > div', 'backgroundColor', '--mui-palette-primary-main')).toBe(
      true,
    )

    // A seeded voucher has no PDF: no action that would answer 404.
    await expect(page.getByText('Moje poukazy')).toBeVisible()
    await expect(page.getByText(/••••1000/)).toBeVisible()
    await expect(page.getByText('zbývá 600 Kč')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Stáhnout PDF' })).toHaveCount(0)

    await page.getByRole('button', { name: /^Skončené \(\d+\)$/ }).click()
    await expect(page.getByText(/Platnost skončila .* zbývalo 2 z 5/)).toBeVisible()

    const row = buyRow(page, 'Mix 8')
    await expect(row).toContainText('8 vstupů · platí 6 měsíců')
    await expect(row).toContainText('1 800 Kč')
    const box = await row.boundingBox()
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44)
  })

  test('the wallet has the same two tabs', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 800 })
    await signInCustomerAt(page, 'test-customer', centreUrl('jih', '/credit'))
    await expect(tab(page, 'Kredit')).toHaveAttribute('aria-current', 'page')
    await tab(page, 'Permanentky').click()
    await expect(page).toHaveURL(/\/credit\/passes$/)
  })

  test('a desktop lists what can be bought as cards beside what is held', async ({ page }) => {
    await openPasses(page, 'test-customer', 1280)
    const held = await page.getByRole('progressbar', { name: 'Squash' }).first().boundingBox()
    const buy = await buyRow(page, 'Mix 8').boundingBox()
    expect(buy?.x ?? 0).toBeGreaterThan((held?.x ?? 0) + (held?.width ?? 0))
  })

  test("a membership the customer has by hand is refused in the customer's words", async ({ page }) => {
    await openPasses(page, 'test-customer')
    await buyRow(page, 'Členství roční').click()
    await expect(page.getByRole('heading', { name: 'Shrnutí a platba' })).toBeVisible()
    await expect(page.getByText(/^Platí od .* do /)).toBeVisible()
    await expect(page.getByText(/^Ceny skupiny Členové · rezervace 21 dní dopředu · 2 h zdarma$/)).toBeVisible()
    await page.getByRole('button', { name: /^Zaplatit 4\s800\sKč$/ }).click()
    await expect(page.getByText('Členství v této skupině už máte.')).toBeVisible()
  })

  test('a product no longer on sale reads as such, with the way back', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 800 })
    await signInCustomerAt(
      page,
      'test-customer',
      centreUrl('jih', `${PASSES}/buy/00000000-0000-4000-8000-000000000000`),
    )
    await expect(page.getByText('Tento produkt se teď neprodává.')).toBeVisible()
    await page.getByRole('link', { name: 'Zpět na permanentky' }).click()
    await expect(page).toHaveURL(/\/credit\/passes$/)
  })
})

test.describe('a debtor', () => {
  const USER = 'test-customer-trusted'
  const debtOf = async (request: Parameters<typeof centreClient>[0]) => {
    const client = await centreClient(request, USER, 'jih', customer)
    return ((await (await client.send('GET', '/me/wallet')).json()) as { debtMinor: number }).debtMinor
  }

  test('reads why before any tap: no purchase opens, and the checkout has its button off', async ({
    page,
    request,
  }) => {
    test.skip((await debtOf(request)) === 0, 'the seeded debt is paid: reseed the stack')
    await openPasses(page, USER)
    await expect(page.getByText(/^Máte nezaplacený dluh\./)).toBeVisible()
    await expect(page.getByRole('link', { name: /^Zaplatit dluh 400\sKč$/ })).toBeVisible()
    await expect(page.getByRole('link', { name: /^Prodloužit/ })).toHaveCount(0)
    await expect(page.getByText('8 vstupů · platí 6 měsíců').first()).toBeVisible()
    await expect(page.getByRole('link', { name: /^Mix 8/ })).toHaveCount(0)

    await page.goto(centreUrl('jih', `${PASSES}/buy/${MIX_8}`))
    await expect(page.getByText(/^Máte nezaplacený dluh\./)).toBeVisible()
    await expect(page.getByRole('button', { name: /^Zaplatit 1\s800\sKč$/ })).toBeDisabled()
  })

  test('pays the debt, then renews: the next period waits with its own dates', async ({ page, request }) => {
    test.skip(!process.env.E2E_FAKE_COMGATE_URL, 'needs the stack to run the Comgate simulator')
    await openPasses(page, USER)
    if ((await debtOf(request)) > 0) {
      await page.getByRole('link', { name: /^Zaplatit dluh/ }).click()
      await page.getByRole('button', { name: /^Zaplatit( online)? 400\sKč$/ }).click()
      await page.getByRole('button', { name: 'Zaplatit', exact: true }).click()
      await expect(page.getByRole('heading', { name: 'Zaplaceno' })).toBeVisible()
      await expect.poll(() => debtOf(request)).toBe(0)
      await page.goto(centreUrl('jih', PASSES))
    }
    await expect(page.getByText(/^Máte nezaplacený dluh\./)).toHaveCount(0)
    await page.getByRole('link', { name: /^Prodloužit o rok · 4\s800\sKč$/ }).click()
    await expect(page.getByText(/^Platí od .* do /)).toBeVisible()
    await page.getByRole('button', { name: /^Zaplatit 4\s800\sKč$/ }).click()
    await page.getByRole('button', { name: 'Zaplatit', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Zaplaceno' })).toBeVisible()
    await page.getByRole('link', { name: 'Moje permanentky' }).click()
    await expect(page.getByText(/platí od .* do /).first()).toBeVisible()
  })
})

test.describe('buying through the gateway', () => {
  test.skip(!process.env.E2E_FAKE_COMGATE_URL, 'needs the stack to run the Comgate simulator')

  test('a membership of 6 months: its dates, its wording, and a renewal that waits with its own', async ({
    page,
    request,
  }) => {
    const admin = await centreClient(request, 'test-centre-admin')
    const stamp = Date.now().toString(36)
    const group = await admin.json<{ id: string }>('POST', GROUPS_PATH, 201, {
      name: `${QE_PREFIX}Půlroční ${stamp}`,
      joinRule: 'membership',
      validity: validity('permanent'),
    })
    const name = `${QE_PREFIX}Členství půlroční ${stamp}`
    const product = await admin.json<{ id: string }>('POST', '/products', 201, {
      kind: 'membership',
      name,
      priceMinor: 300_000,
      vatRateBp: 2100,
      soldOnline: true,
      soldAtDesk: true,
      periodMonths: 6,
      grantsGroupId: group.id,
    })
    try {
      const pay = async () => {
        await page.getByRole('button', { name: /^Zaplatit 3\s000\sKč$/ }).click()
        await page.getByRole('button', { name: 'Zaplatit', exact: true }).click()
        await expect(page.getByRole('heading', { name: 'Zaplaceno' })).toBeVisible()
        await page.getByRole('link', { name: 'Moje permanentky' }).click()
      }
      const held = async () => {
        const client = await centreClient(request, 'test-customer', 'jih', customer)
        const { memberships } = (await (await client.send('GET', '/me/holdings')).json()) as {
          memberships: { name: string; periodMonths: number; startsOn: string; endsOn: string }[]
        }
        return memberships.filter((row) => row.name === name)
      }
      await openPasses(page, 'test-customer')
      const row = buyRow(page, name)
      await expect(row).toContainText('6 měsíců')
      await row.click()
      await expect(page.getByText(/^Platí od .* do /)).toBeVisible()
      await pay()

      const [first] = await held()
      expect(first?.periodMonths).toBe(6)
      const card = page.getByText(new RegExp(`^6 měsíců · platí do .*${stamp}$`))
      await expect(card).toBeVisible()
      await page.getByRole('link', { name: /^Prodloužit o 6 měsíců · 3\s000\sKč$/ }).click()
      await pay()

      const rows = await held()
      expect(rows).toHaveLength(2)
      const [earlier, later] = [...rows].sort((a, b) => a.startsOn.localeCompare(b.startsOn))
      const dayAfter = new Date(Date.parse(earlier?.endsOn ?? '') + 86_400_000).toISOString().slice(0, 10)
      expect(later?.startsOn).toBe(dayAfter)
      expect(later?.periodMonths).toBe(6)
      await expect(page.getByText(new RegExp(`^6 měsíců · platí od .* do .*${stamp}$`))).toBeVisible()
    } finally {
      await admin.json('POST', `/products/${product.id}/archive`, 200)
    }
  })

  test('a pass, without credit: the return page, "Moje permanentky", and the new pass', async ({ page, request }) => {
    const before = count((await holdingsOf(request, 'test-customer')).passes, 'Mix 8')
    await openPasses(page, 'test-customer')
    await buyRow(page, 'Mix 8').click()
    await expect(page.getByText('5× squash, 2× tenis, 1× sauna')).toBeVisible()
    // Credit that covers the price is chosen for the customer, one that pays a part is not, and other specs on the stack
    // move test-customer's balance: this purchase says itself that credit stays out of it.
    const credit = page.getByRole('checkbox', { name: /^Kredit · zůstatek/ })
    if (await credit.isChecked()) await credit.locator('..').click()
    await expect(credit).not.toBeChecked()
    await page.getByRole('button', { name: /^Zaplatit 1\s800\sKč$/ }).click()
    await page.getByRole('button', { name: 'Zaplatit', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Zaplaceno' })).toBeVisible()
    await expect(page.getByText('Platba online')).toBeVisible()
    await expect(page.getByText(/^Zaplaceno 1\s800\sKč$/)).toBeVisible()
    await page.getByRole('link', { name: 'Moje permanentky' }).click()
    await expect(page).toHaveURL(/\/credit\/passes$/)
    expect(count((await holdingsOf(request, 'test-customer')).passes, 'Mix 8')).toBe(before + 1)
  })

  test('a voucher online: paid, prepared by the worker, its PDF in the account (VOU-1)', async ({ page, request }) => {
    test.setTimeout(120_000)
    const before = (await holdingsOf(request, 'test-customer')).vouchers.length
    await openPasses(page, 'test-customer')
    await buyRow(page, 'Poukaz 500').click()
    await page.getByRole('button', { name: /^Zaplatit 500\sKč$/ }).click()
    await page.getByRole('button', { name: 'Zaplatit', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Zaplaceno' })).toBeVisible()
    await expect(page.getByText('PDF najdete v účtu, jakmile bude připravené.')).toBeVisible()
    await expect.poll(async () => (await holdingsOf(request, 'test-customer')).vouchers.length).toBe(before + 1)

    execFileSync('node', ['dist/cron/products-work.js'], {
      cwd: process.env.E2E_API_DIR,
      env: { ...process.env, ...stackEnv() },
      stdio: 'pipe',
    })
    await page.goto(centreUrl('jih', PASSES))
    const download = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Stáhnout PDF' }).first().click()
    const file = await download
    expect(
      readFileSync(await file.path())
        .subarray(0, 4)
        .toString(),
    ).toBe('%PDF')
  })

  test('cancelled at the gateway: nothing was bought, and a new try is a new purchase', async ({ page, request }) => {
    const before = count((await holdingsOf(request, 'test-customer')).passes, 'Squash 10×')
    await openPasses(page, 'test-customer')
    await buyRow(page, 'Squash 10×').click()
    await page.getByRole('button', { name: /^Zaplatit 2\s900\sKč$/ }).click()
    await page.getByRole('button', { name: 'Zrušit', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Platba je zrušená' })).toBeVisible()
    await expect(page.getByText('Peníze se nepohnuly a produkt jste nezískali.')).toBeVisible()
    await page.getByRole('link', { name: 'Zpět na permanentky' }).click()
    expect(count((await holdingsOf(request, 'test-customer')).passes, 'Squash 10×')).toBe(before)
    await buyRow(page, 'Squash 10×').click()
    await page.getByRole('button', { name: /^Zaplatit 2\s900\sKč$/ }).click()
    await expect(page.getByRole('button', { name: 'Zrušit', exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Zrušit', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Platba je zrušená' })).toBeVisible()
  })
})
