import { type APIRequestContext, expect, type Locator, type Page, test } from '@playwright/test'

import { centreClient, expectThemeColour, QE_PREFIX } from '../support/catalogue.ts'
import { expectMinTarget, expectNoHorizontalScroll } from '../support/page.ts'
import { type CustomerGroup, GROUPS_PATH, listGroups } from '../support/pricing.ts'
import { centreUrl, signInStaff } from '../support/stack.ts'

// screen-admin-products, G-V1 to G-V4 and G-V12 (docs/superpowers/plans/2026-10-31-passes-memberships-vouchers.md, W1) on
// the real stack, signed in through Keycloak with TOTP: creating a pass through the dialog, its price saving by itself,
// a discount code shown once with its copy button, the theme's tokens, the touch targets, and Sauna ("Rezervuje se" off)
// out of the customer's picker. At phone and desktop width in both themes. Whatever a run creates carries the QE prefix
// and is archived afterwards.

const ADMIN = 'test-centre-admin'
const ROUTE = '/admin/products'
const PRODUCTS = '/products'
const CODES = '/discount-codes'

const stamp = () => Date.now().toString(36)

const sweep = async (request: APIRequestContext) => {
  const api = await centreClient(request, ADMIN)
  for (const kind of ['pass', 'membership']) {
    const products = await api.json<{ id: string; name: string; status: string }[]>(
      'GET',
      `${PRODUCTS}?kind=${kind}`,
      200,
    )
    for (const product of products.filter((row) => row.name.startsWith(QE_PREFIX) && row.status !== 'archived'))
      await api.json('POST', `${PRODUCTS}/${product.id}/archive`, 200)
  }
  const groups: CustomerGroup[] = await listGroups(api)
  for (const group of groups.filter((row) => row.name.startsWith(QE_PREFIX) && row.archivedAt === null))
    await api.json('POST', `${GROUPS_PATH}/${group.id}/archive`, 200)
  const codes = await api.json<{ id: string; code: string; archivedAt: string | null }[]>('GET', CODES, 200)
  for (const code of codes.filter((row) => row.code.startsWith('QE') && row.archivedAt === null))
    await api.json('POST', `${CODES}/${code.id}/archive`, 200)
}

const openSelect = async (page: Page, scope: Locator, label: RegExp, option: string) => {
  await scope.getByRole('button', { name: label }).click()
  await page.getByRole('option', { name: option, exact: true }).click()
  const confirm = page.getByRole('button', { name: new RegExp(`^(Použít|Vybrat|Potvrdit).*${option}`) })
  if (await confirm.isVisible()) await confirm.click()
}

const tab = (page: Page, name: string) => page.getByRole('navigation', { name: 'Produkty' }).getByRole('link', { name })

const VARIANTS = [
  { name: 'desktop, light', width: 1440, height: 1000, scheme: 'light' },
  { name: 'desktop, dark', width: 1440, height: 1000, scheme: 'dark' },
  { name: 'phone, light', width: 375, height: 812, scheme: 'light' },
  { name: 'phone, dark', width: 375, height: 812, scheme: 'dark' },
] as const

test.describe('Produkty (G-V1 to G-V4)', () => {
  test.afterAll(async ({ request }) => {
    await sweep(request)
  })

  for (const { name, width, height, scheme } of VARIANTS) {
    const phone = width < 600

    test(`creates a pass, saves its price, creates a code: ${name}`, async ({ page }) => {
      await page.setViewportSize({ width, height })
      await page.emulateMedia({ colorScheme: scheme })
      await page.goto(centreUrl('jih', ROUTE))
      await signInStaff(page, ADMIN)
      await expect(page).toHaveURL(/\/admin\/products\/passes/)
      await expect(page.getByRole('heading', { name: 'Produkty', level: 1 })).toBeVisible()

      // The drawn tokens, not a literal: the current tab and the on-sale badge.
      const current = tab(page, 'Permanentky')
      await expect(current).toHaveAttribute('aria-current', 'page')
      await expectThemeColour(current, 'backgroundColor', 'palette-accentTint')
      await expectThemeColour(current, 'color', 'palette-accentStrong')
      await expectMinTarget(current)
      await expectNoHorizontalScroll(page)

      const title = `${QE_PREFIX}Mix 8 ${stamp()}`
      await page.getByRole('button', { name: 'Nová permanentka' }).click()
      const dialog = page.getByRole('dialog', { name: 'Nová permanentka' })
      await expect(dialog.getByRole('button', { name: /^DPH/ })).toContainText('Vyberte sazbu')
      await dialog.getByRole('button', { name: 'Vytvořit' }).click()
      await expect(dialog.getByText('Zadejte název.')).toBeVisible()
      await expect(dialog.getByText('Zadejte cenu.')).toBeVisible()
      await expect(dialog.getByText('Vyberte sazbu DPH.')).toBeVisible()

      await dialog.getByLabel('Název').fill(title)
      await openSelect(page, dialog, /^Služba/, 'Squash')
      await dialog.getByLabel(/^Počet vstupů/).fill('5')
      await dialog.getByRole('button', { name: 'Přidat službu' }).click()
      await openSelect(page, dialog, /^Služba: Vyberte/, 'Sauna')
      await dialog
        .getByLabel(/^Počet vstupů/)
        .nth(1)
        .fill('1')
      await dialog.getByLabel('Cena').fill('1800')
      await openSelect(page, dialog, /^DPH/, '12 %')
      await dialog.getByRole('button', { name: 'Vytvořit' }).click()
      await expect(dialog).toBeHidden()

      // A sold count of 0 reads as "0 prodaných", in the success tint.
      const editor = page.getByRole('region', { name: title })
      const badge = editor.getByText('V prodeji · 0 prodaných')
      await expect(badge).toBeVisible()
      await expectThemeColour(badge, 'color', 'palette-success-main')
      await expectThemeColour(badge, 'backgroundColor', 'palette-successSoft')
      await expect(page.getByRole('button', { name: /^Uložit/ })).toHaveCount(0)
      await expectNoHorizontalScroll(page)
      for (const target of [
        editor.getByRole('button', { name: /^Služba/ }).first(),
        editor
          .getByLabel(/^Počet vstupů/)
          .first()
          .locator('..'),
        editor.getByRole('button', { name: 'Odebrat Sauna' }),
        editor.getByRole('button', { name: 'Přidat službu' }),
        editor.getByRole('button', { name: 'Archivovat' }),
        editor.getByRole('button', { name: /^DPH/ }),
      ])
        await expectMinTarget(target)
      expect(
        (await editor.getByRole('switch', { name: 'Prodávat online' }).locator('xpath=ancestor::span[1]').boundingBox())
          ?.height,
      ).toBeGreaterThanOrEqual(44)

      // The price saves by itself, and takes nothing but digits.
      const price = editor.getByLabel('Cena')
      await price.click()
      await price.press('ControlOrMeta+a')
      await price.pressSequentially('2x4a0-0')
      await expect(price).toHaveValue('2400')
      const saved = page.waitForResponse((response) => response.request().method() === 'PATCH')
      await price.blur()
      expect((await saved).status()).toBe(200)
      await expect(price).toHaveValue('2 400')
      await expect(editor.getByText('Uloženo')).toBeAttached()
      await page.reload()
      await expect(page.getByRole('region', { name: title }).getByLabel('Cena')).toHaveValue('2 400')

      if (phone) await page.getByRole('button', { name: 'Permanentky' }).click()
      await expect(tab(page, 'Slevové kódy')).toBeVisible()
      await tab(page, 'Slevové kódy').click()
      await page.getByRole('button', { name: 'Nový kód' }).click()
      const form = page.getByRole('dialog', { name: 'Nový kód' })
      await form.getByLabel('Předpona').fill('qe')
      await expect(form.getByLabel('Předpona')).toHaveValue('QE')
      await form.getByRole('textbox', { name: 'Sleva', exact: true }).fill('10')
      await openSelect(page, form, /^Platí pro/, 'Squash')
      await form.getByRole('button', { name: 'Vytvořit kód' }).click()

      const created = page.getByRole('dialog', { name: 'Kód je vytvořený' })
      await expect(created.getByText(/^QE-[0-9A-HJKMNP-TV-Z]{12}$/)).toBeVisible()
      await expect(created.getByText('10 % · Squash')).toBeVisible()
      await created.getByRole('button', { name: 'Kopírovat' }).click()
      await expect(created.getByRole('button', { name: 'Zkopírováno' })).toBeVisible()
      await expectMinTarget(created.getByRole('button', { name: 'Zkopírováno' }))
      await created.getByRole('button', { name: 'Hotovo' }).click()
      await expect(created).toBeHidden()
      await expectNoHorizontalScroll(page)

      await page.screenshot({
        path: test.info().outputPath(`products-${name.replace(/\W+/g, '-')}.png`),
        fullPage: true,
      })
    })
  }

  test('reads the seeded figures on each tab', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1000 })
    await page.goto(centreUrl('jih', ROUTE))
    await signInStaff(page, ADMIN)

    const list = page.getByRole('radiogroup', { name: 'Produkty' })
    await expect(list.getByText('Mix 8', { exact: true })).toBeVisible()
    await expect(list.getByText('Jen na recepci · 3 měsíce')).toBeVisible()
    await page.getByRole('button', { name: /^Archivované/ }).click()
    await expect(page.getByText('Squash 5×')).toBeVisible()

    await tab(page, 'Členství').click()
    await expect(page.getByLabel('Rezervovat dopředu')).toHaveValue('21')
    await expect(page.getByLabel('Za období')).toHaveValue('2')
    await expect(page.getByRole('button', { name: /^Skupina/ })).toContainText('Členové')

    await tab(page, 'Poukazy').click()
    await expect(page.getByRole('button', { name: /^DPH/ })).toHaveCount(0)
    await expect(page.getByText('Zákazník zaplatí stejnou částku')).toBeVisible()

    await tab(page, 'Slevové kódy').click()
    await expect(page.getByText('JARO20-7KQ4M2XP9T3H').first()).toBeVisible()
    await expect(page.getByText('Použito 49 z 50').first()).toBeVisible()
    const limit = page.getByLabel('Limit použití')
    await limit.click()
    await limit.press('ControlOrMeta+a')
    await limit.pressSequentially('10')
    await limit.blur()
    await expect(page.getByRole('button', { name: 'Opravit hodnotu' })).toBeVisible()
  })
})

test.describe('Členství (G-V1, G-V12)', () => {
  test.afterAll(async ({ request }) => {
    await sweep(request)
  })

  test('a price above the limit says the limit, and nothing is saved', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1000 })
    await page.goto(centreUrl('jih', '/admin/products/memberships'))
    await signInStaff(page, ADMIN)
    await page.getByRole('radio', { name: /Členství roční/ }).click()

    const price = page.getByRole('region', { name: 'Členství roční' }).getByLabel('Cena', { exact: true })
    const writes: string[] = []
    page.on('request', (request) => {
      if (request.method() === 'PATCH') writes.push(request.url())
    })
    await price.fill('480022323')
    await price.blur()

    await page.getByRole('button', { name: 'Opravit hodnotu' }).hover()
    await expect(page.getByRole('tooltip')).toContainText(/Cena může být nejvýš 100\s000\sKč\./)
    expect(writes).toEqual([])
  })

  test('a group by membership keeps its diacritics and gives a membership its free hours', async ({ page }) => {
    const groupName = `${QE_PREFIX}Členové ${stamp()}`
    await page.setViewportSize({ width: 1440, height: 1000 })
    await page.goto(centreUrl('jih', '/admin/customer-groups'))
    await signInStaff(page, ADMIN)

    await page.getByRole('button', { name: 'Nová skupina' }).click()
    const dialog = page.getByRole('dialog', { name: 'Nová skupina' })
    await dialog.getByLabel('Název').fill(groupName)
    await dialog.getByRole('radio', { name: /Členstvím/ }).check({ force: true })
    await expect(dialog.getByRole('button', { name: /^Platnost/ })).toHaveCount(0)
    await dialog.getByRole('button', { name: 'Vytvořit skupinu' }).click()
    await expect(dialog).toBeHidden()
    const row = page.getByRole('row', { name: new RegExp(groupName) })
    await expect(row.getByText('Zákazník koupí členství')).toBeVisible()
    await expect(row.getByText('Podle členství')).toBeVisible()

    await page.goto(centreUrl('jih', '/admin/products/memberships'))
    const title = `${QE_PREFIX}Členství ${stamp()}`
    await page.getByRole('button', { name: 'Nové členství' }).click()
    const form = page.getByRole('dialog', { name: 'Nové členství' })
    await form.getByLabel('Název').fill(title)
    await openSelect(page, form, /^Skupina/, groupName)
    await form.getByLabel('Cena').fill('4800')
    await openSelect(page, form, /^DPH/, '12 %')
    const months = form.getByLabel('Období')
    await expect(months).toHaveValue('12')
    await months.fill('37')
    await form.getByRole('button', { name: 'Vytvořit' }).click()
    await expect(form.getByText('Zadejte počet měsíců od 1 do 36.')).toBeVisible()
    await months.fill('6')
    await form.getByRole('button', { name: 'Vytvořit' }).click()
    await expect(form).toBeHidden()

    const editor = page.getByRole('region', { name: title })
    await expect(editor.getByLabel('Období', { exact: true })).toHaveValue('6')
    await expect(page.getByRole('radiogroup', { name: 'Produkty' }).getByText(`6 měsíců · ${groupName}`)).toBeVisible()
    await expect(editor.getByLabel('Za období')).toHaveCount(0)
    await openSelect(page, editor, /^Hodiny zdarma/, 'Squash')
    const hours = editor.getByLabel('Za období')
    await hours.click()
    await hours.pressSequentially('2')
    const saved = page.waitForResponse((response) => response.request().method() === 'PATCH')
    await hours.blur()
    expect((await saved).status()).toBe(200)
    await page.reload()
    await expect(page.getByRole('region', { name: title }).getByLabel('Za období')).toHaveValue('2')
    await expect(
      page.getByRole('region', { name: title }).getByRole('button', { name: /^Hodiny zdarma/ }),
    ).toContainText('Squash')
  })
})

test.describe('Sporty a kurty (G-V12)', () => {
  test('a sport with courts stays bookable; Sauna is out of the customer’s picker and the price lists', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 1000 })
    await page.goto(centreUrl('jih', '/admin/resources'))
    await signInStaff(page, ADMIN)

    await page.getByText('Squash', { exact: true }).first().waitFor()
    await expect(
      page.getByRole('region', { name: 'Platba' }).getByRole('switch', { name: 'Permanentky' }),
    ).toBeVisible()
    await expect(page.getByRole('region', { name: 'Platba' }).getByRole('switch', { name: 'Poukazy' })).toBeVisible()
    await page.getByRole('switch', { name: 'Rezervuje se' }).click()
    const refuse = page.getByRole('button', { name: 'Opravit hodnotu' })
    await refuse.hover()
    await expect(page.getByRole('tooltip')).toContainText('Nejdřív odeberte kurty.')

    await page.getByText('Sauna', { exact: true }).first().click()
    const switchOff = page.getByRole('switch', { name: 'Rezervuje se' })
    await expect(switchOff).not.toBeChecked()
    await expect(page.getByText('Bez kurtů a rezervací. Vstup se odečítá z permanentky na recepci.')).toBeVisible()
    await expect(page.getByRole('region', { name: 'Platba' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Uložit změny' })).toHaveCount(0)

    await page.goto(centreUrl('jih', '/admin/price-lists'))
    await page
      .getByRole('button', { name: /^Sport/ })
      .first()
      .click()
    await expect(page.getByRole('option', { name: 'Squash' })).toBeVisible()
    await expect(page.getByRole('option', { name: 'Sauna' })).toHaveCount(0)
    await page.keyboard.press('Escape')

    await page.goto(centreUrl('jih', '/book'))
    await expect(page.getByText('Squash').first()).toBeVisible()
    await expect(page.getByText('Sauna', { exact: true })).toHaveCount(0)
  })
})
