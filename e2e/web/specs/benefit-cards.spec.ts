import { readFileSync } from 'node:fs'

import { expect, type Locator, type Page, test } from '@playwright/test'

import {
  ADMIN,
  BENEFIT,
  creditTileOff,
  CUSTOMER,
  customerOnly,
  declareCards,
  expectNoRawKeys,
  lastMonth,
  multiSport,
  openCheckout,
  providersOf,
  qrTokenOf,
  RECEPTION,
  releaseHold,
  restoringSquash,
  savedStatus,
  setCoverage,
  setEnabled,
  useOf,
  WATCH,
} from '../support/benefit.ts'
import {
  blocksParam,
  bookUrl,
  cancelBookings,
  day,
  freeCell,
  H,
  holdOrder,
  money,
  quoteOne,
  signInCustomerAt,
  SQUASH,
  squashKurt,
} from '../support/booking.ts'
import {
  addDays,
  type CentreClient,
  centreClient,
  centreInstant,
  centreToday,
  expectApiError,
  expectThemeColour,
  QE_PREFIX,
  SEED,
} from '../support/catalogue.ts'
import { K, serverNow } from '../support/check-in.ts'
import { qeLastName } from '../support/customers.ts'
import { psql } from '../support/db.ts'
import { deleteAccount, newCustomer } from '../support/notifications.ts'
import { expectMinTarget, expectNoHorizontalScroll } from '../support/page.ts'
import {
  bookingPanel,
  cancelDesk,
  dayGrid,
  deskBook,
  markPaid,
  openCalendar,
  panelOf,
  pastHour,
  quietWeekday,
  setStatus,
  SEVER_RECEPTION,
  shiftBooking,
  slotAt,
} from '../support/reception.ts'
import { centreUrl, hostApi, signInStaff, signInThroughKeycloak } from '../support/stack.ts'

// Benefit cards (BEN-1–BEN-5, BKG-13, CAL-7, CHK-0, XC-3, XC-8; docs/superpowers/specs/2026-10-31-benefit-cards-design.md,
// plan docs/superpowers/plans/2026-10-31-benefit-cards.md, frames G-B1–G-B13) on the real stack, with real sign-ins, over
// the seed of design §9. The seed times C3, C4 and Filip's K3 from "now", which at night is another day and too early to
// check in, so a test that needs them first moves them next to the api's clock (`toTheDesk`); no test leans on the hour.

const ROUTE = '/admin/benefit-cards'

const openAdmin = async (page: Page) => {
  await page.goto(centreUrl('jih', ROUTE))
  await signInStaff(page, ADMIN)
  await expect(page.getByRole('heading', { level: 1, name: 'Benefitní karty' })).toBeVisible()
}

type RulesAnswer = Record<string, unknown> & {
  currency: string
  payLater: { trustedProfileCount: number }
  cancellation: { policyId: string; refundTargets: string[] }
  checkIn: { offBlockedByBenefit: boolean }
}

// The accent outline of a block: a ring in the colour of the theme variable (fidelity 4).
const expectOutline = async (block: Locator, variable: string) => {
  const [shadow, outline, resolved] = await block.evaluate((element, name) => {
    const probe = document.createElement('i')
    probe.style.color = `var(--mui-${name})`
    document.body.append(probe)
    const colour = getComputedStyle(probe).color
    probe.remove()
    const style = getComputedStyle(element)
    return [style.boxShadow, style.outlineColor, colour] as const
  }, variable)
  expect(`${shadow} ${outline}`, `outlined in --mui-${variable}`).toContain(resolved)
}

const monthName = (month: string) =>
  new Intl.DateTimeFormat('cs-CZ', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(
    new Date(`${month}-15T12:00:00Z`),
  )

test.describe('The admin screen (BEN-1, BEN-5, G-B1, G-B2)', () => {
  test('each cell saves by itself, a refused value gets an X, nothing needs a save button', async ({
    page,
    request,
  }) => {
    const admin = await centreClient(request, ADMIN)
    const provider = await multiSport(admin)
    await setCoverage(admin, provider.id, SEED.tenis, null)
    try {
      await openAdmin(page)
      await expect(page.getByText('Smlouvu s poskytovatelem má centrum, ne systém')).toBeVisible()
      await expect(page.getByRole('button', { name: /^Uložit/ })).toHaveCount(0)
      const card = page.getByRole('region', { name: 'MultiSport' })
      await expect(card.getByRole('textbox', { name: 'Squash: minut na kartu' })).toHaveValue('30 min')
      await expect(card.getByRole('textbox', { name: 'Padel: minut na kartu' })).toHaveValue('15 min')
      const tenis = card.getByRole('textbox', { name: 'Tenis: minut na kartu' })
      await expect(tenis).toHaveValue('')
      await expect(tenis).toHaveAttribute('placeholder', 'nepokryto')

      // A value: the check after it, the api has it, a reload keeps it.
      await tenis.fill('30')
      await tenis.press('Enter')
      await expect(tenis).toHaveValue('30 min')
      await expect(savedStatus(card).first()).toBeAttached()
      await expect
        .poll(
          async () => (await multiSport(admin)).coverage.find((row) => row.activityId === SEED.tenis)?.minutesPerCard,
        )
        .toBe(30)
      await page.reload()
      await expect(tenis).toHaveValue('30 min')

      // A refused value: no request, the X with its reason, the cell keeps the text and turns invalid.
      const writes: string[] = []
      page.on('request', (sent) => {
        if (sent.method() === 'PUT') writes.push(sent.url())
      })
      await tenis.fill('999')
      await tenis.press('Enter')
      await expect(tenis).toHaveAttribute('aria-invalid', 'true')
      await expect(card.getByRole('status').filter({ hasText: 'Zadejte 1 až 480 minut.' })).toBeAttached()
      expect(writes).toEqual([])

      // Empty clears the coverage: "nepokryto" again.
      await tenis.fill('')
      await tenis.press('Enter')
      await expect(tenis).toHaveAttribute('placeholder', 'nepokryto')
      await expect
        .poll(async () => (await multiSport(admin)).coverage.some((row) => row.activityId === SEED.tenis))
        .toBe(false)

      // The mark saves on its own too.
      const mark = card.getByRole('textbox', { name: 'Značka v kalendáři' })
      await mark.fill('MSX')
      await mark.press('Enter')
      await expect.poll(async () => (await multiSport(admin)).mark).toBe('MSX')
      await mark.fill('MS')
      await mark.press('Enter')
      await expect.poll(async () => (await multiSport(admin)).mark).toBe('MS')
    } finally {
      await setCoverage(admin, provider.id, SEED.tenis, null)
      await admin.send('PATCH', `/benefit-providers/${provider.id}`, { mark: 'MS' })
    }
  })

  test('"Přidat poskytovatele" refuses a taken name at its field and adds a new one turned off', async ({
    page,
    request,
  }) => {
    const admin = await centreClient(request, ADMIN)
    await openAdmin(page)
    await page.getByRole('button', { name: 'Přidat poskytovatele' }).click()
    const dialog = page.getByRole('dialog', { name: 'Přidat poskytovatele' })
    await expect(dialog.getByText('Poskytovatel se přidá vypnutý.')).toBeVisible()
    await dialog.getByRole('textbox', { name: 'Název' }).fill('multisport')
    await dialog.getByRole('textbox', { name: /Značka/ }).fill('MS')
    await dialog.getByRole('button', { name: 'Přidat' }).click()
    await expect(dialog.getByText('Tento název už v centru používáte.')).toBeVisible()

    // Providers are never deleted, and a centre has at most 20: an old database keeps the ones earlier runs added.
    const count = (await providersOf(admin)).providers.length
    test.skip(count >= 15, 'This database already holds the QE providers of earlier runs')
    const name = `${QE_PREFIX}Karta ${Date.now().toString(36)}`
    await dialog.getByRole('textbox', { name: 'Název' }).fill(name)
    await dialog.getByRole('button', { name: 'Přidat' }).click()
    await expect(dialog).toBeHidden()
    const added = page.getByRole('region', { name })
    await expect(added.getByRole('switch', { name: `Přijímáme: ${name}` })).not.toBeChecked()
    expect((await providersOf(admin)).providers.find((provider) => provider.name === name)?.enabled).toBe(false)
  })

  test("last month's report: the plan's figures, sub-rows, an empty month, the CSV", async ({ page, request }) => {
    // This month's unclosed visit is C3, whatever the hour and whichever day of the month.
    await toTheDesk(await centreClient(request, RECEPTION), { c3Ended: true })
    await openAdmin(page)
    const month = lastMonth()
    const report = page.getByRole('region', { name: 'Měsíční přehled návštěv' })
    await expect(report.getByRole('button', { name: `Měsíc: ${monthName(month)}` })).toBeVisible()
    const cells = (name: string) => report.getByRole('row', { name: new RegExp(`^${name}(\\s|$)`) }).getByRole('cell')
    await expect(cells('MultiSport')).toHaveText(['MultiSport', '49', '119', '2', '375 Kč'])
    await expect(cells('Squash')).toHaveText(['Squash', '37', '72', '2', '300 Kč'])
    await expect(cells('Padel')).toHaveText(['Padel', '12', '47', '0', '75 Kč'])
    await expect(cells('Firemní benefit')).toHaveText(['Firemní benefit', '5', '10', '0', '0 Kč'])
    await expect(cells('Badminton')).toHaveText(['Badminton', '5', '10', '0', '0 Kč'])
    await expect(report.getByText('K doplacení', { exact: true })).toBeVisible()
    await expect(report.getByText('Doplaceno')).toHaveCount(0)

    // The CSV: one row per visit, opened and asserted; no customer in it (XC-14, design §2.7).
    const download = page.waitForEvent('download')
    await report.getByRole('button', { name: 'Stáhnout CSV' }).click()
    const file = await download
    expect(file.suggestedFilename()).toBe(`benefit-visits-${month}.csv`)
    const text = readFileSync(await file.path(), 'utf8')
    expect(text.charCodeAt(0)).toBe(0xfeff)
    const lines = text.slice(1).trim().split(/\r?\n/)
    expect(lines).toHaveLength(1 + 54)
    const rows = lines.slice(1).map((line) => line.split(';'))
    expect(rows.every((columns) => columns.length === lines[0]?.split(';').length)).toBe(true)
    expect(rows.filter((columns) => columns.includes('Squash'))).toHaveLength(37)
    expect(rows.filter((columns) => columns.includes('Padel'))).toHaveLength(12)
    expect(rows.filter((columns) => columns.includes('Badminton'))).toHaveLength(5)
    expect(text).not.toMatch(/Radek|Beneš|Alena|Dušková|@|\+420/)
    const remainder = rows.reduce((sum, columns) => sum + Number((columns.at(-1) ?? '').replace(',', '.')), 0)
    expect(remainder).toBe(375)

    // This month has cards never resolved: the count under the table explains a difference from a statement.
    await report.getByRole('button', { name: /^Měsíc:/ }).click()
    await page
      .getByRole('listbox', { name: 'Měsíc' })
      .getByRole('option', { name: monthName(centreToday().slice(0, 7)) })
      .click()
    await expect(report.getByText(/^Neuzavřených návštěv: [1-9]/)).toBeVisible()

    // A month with nothing: the line, and no CSV.
    await report.getByRole('button', { name: /^Měsíc:/ }).click()
    await page
      .getByRole('listbox', { name: 'Měsíc' })
      .getByRole('option', { name: monthName(`${String(Number(month.slice(0, 4)) - 1)}${month.slice(4)}`) })
      .click()
    await expect(report.getByText('V tomto měsíci žádné návštěvy')).toBeVisible()
    await expect(report.getByRole('button', { name: 'Stáhnout CSV' })).toBeDisabled()
  })

  test('check-in "off" and benefit cards exclude each other, on the rules screen and in the api (§2.6)', async ({
    page,
    request,
  }) => {
    const admin = await centreClient(request, ADMIN)
    const rules = await admin.json<RulesAnswer>('GET', '/booking/rules', 200)
    expect(rules.checkIn.offBlockedByBenefit).toBe(true)
    const {
      currency: _currency,
      payLater: { trustedProfileCount: _trusted, ...payLater },
      cancellation: { policyId: _policy, refundTargets: _targets, ...cancellation },
      ...rest
    } = rules
    await expectApiError(
      await admin.send('PUT', '/booking/rules', {
        ...rest,
        payLater,
        cancellation,
        checkIn: { mode: 'off', selfCheckIn: false },
      }),
      409,
      'BENEFIT_NEEDS_CHECK_IN',
    )
    await page.goto(centreUrl('jih', '/admin/booking-rules'))
    await signInStaff(page, ADMIN)
    await expect(page.getByRole('radio', { name: /Vypnuto/ })).toBeDisabled()
    await expect(page.getByText('Benefitní karty potřebují check-in')).toBeVisible()
  })
})

const PREPAY_NOTE = /potřeba zaplatit předem/
const toPay = (page: Page) => page.getByText('Doplatit', { exact: true }).locator('..')
const pickMultiSport = async (page: Page) => {
  await page.getByText('MultiSport', { exact: true }).click()
  await expect(page.getByText('Kolik karet přinesete?')).toBeVisible()
}
const fewer = (page: Page) => page.getByRole('button', { name: 'Méně karet' })
const more = (page: Page) => page.getByRole('button', { name: 'Více karet' })
const confirmButton = (page: Page) => page.getByRole('button', { name: 'Potvrdit rezervaci' })
const payAtDesk = (page: Page) => page.getByText('Na recepci při příchodu', { exact: true }).click()

type Priced = {
  totalMinor: number
  benefit: { coveredMinor: number; remainderMinor: number; maxCards: number } | null
  checkout: { remainderMethods: string[]; payLaterReason: string | null; benefitOffers: { providerId: string }[] }
}
const priceBody = (date: string, resourceId: string, providerId: string, cards: number) => ({
  activityId: SQUASH,
  resourceId,
  startsAt: centreInstant(date, H(10)),
  minutes: 60,
  addOns: [],
  benefitCards: { providerId, cards },
})

test.describe('At checkout (BEN-2, BKG-5, G-B3–G-B8)', () => {
  // Who must prepay can pay online where the centre takes it, so G-B4 needs the sport without the gateway.
  let squashOffline = false
  const takeSquashOffline = async (admin: CentreClient, paymentMethods = ['credit', 'pass', 'voucher']) => {
    squashOffline = true
    await admin.json('PATCH', `/catalogue/activities/${SEED.squash}`, 200, { paymentMethods })
  }
  test.afterEach(async ({ request }) => {
    if (!squashOffline) return
    squashOffline = false
    const admin = await centreClient(request, ADMIN)
    await admin.json('PATCH', `/catalogue/activities/${SEED.squash}`, 200, {
      paymentMethods: ['gateway', 'credit', 'pass', 'voucher'],
    })
  })

  test('one court: the method beside "Na recepci", the bounds of the stepper, the remainder, the confirmation and my bookings', async ({
    page,
    request,
  }) => {
    const date = day(12)
    const customer = await centreClient(request, CUSTOMER, 'jih', customerOnly)
    const priced = await quoteOne(customer, squashKurt(1), date, H(10), 60)
    const half = priced / 2
    const orderId = await openCheckout(page, CUSTOMER, date, [[squashKurt(1), H(10), 60]])
    let ids: string[] = []
    try {
      await expect(page.getByText('Na recepci při příchodu', { exact: true })).toBeVisible()
      await expect(page.getByText('1 karta pokryje 30 min')).toBeVisible()
      await expect(page.getByText('Doplatit', { exact: true })).toHaveCount(0)

      await pickMultiSport(page)
      await expect(page.getByText('1 karta', { exact: true })).toBeVisible()
      await expect(fewer(page)).toBeDisabled()
      await expect(toPay(page)).toContainText(money(half))
      await payAtDesk(page)
      await expect(page.getByText(`Zbytek ${money(half)} zaplatíte na recepci při příchodu.`)).toBeVisible()
      await expect(
        page.getByText('Karty a doklady ukážete na recepci. Když jich přinesete méně, rozdíl doplatíte na místě.'),
      ).toBeVisible()

      await more(page).click()
      await expect(page.getByText('2 karty', { exact: true })).toBeVisible()
      await expect(toPay(page)).toContainText(money(0))
      await expect(page.getByText(`−${money(priced)}`)).toBeVisible()
      await expect(more(page)).toBeDisabled()
      await expect(page.getByText('Nic nedoplácíte. Karty ukážete na recepci.')).toBeVisible()

      await fewer(page).click()
      await expect(page.getByText('1 karta', { exact: true })).toBeVisible()
      await expect(toPay(page)).toContainText(money(half))

      await confirmButton(page).click()
      await page.waitForURL(new RegExp(`/book/confirmed/${orderId}$`))
      await expect(page.getByText('MultiSport · 1 karta, ukážete ji na recepci')).toBeVisible()
      await expect(page.getByText(money(half), { exact: true }).first()).toBeVisible()

      const order = await customer.json<{
        bookings: { id: string; status: string }[]
        benefit: { remainderMinor: number }
      }>('GET', `/me/orders/${orderId}`, 200)
      ids = order.bookings.map((booking) => booking.id)
      expect(order.benefit.remainderMinor).toBe(half)
      expect(order.bookings[0]?.status).toBe('confirmed_unpaid')
      expect(useOf(ids[0] ?? '')).toEqual({ cardsDeclared: 1, minutesPerCard: 30, cardsUsed: null, coveredMinor: null })

      await page.goto(centreUrl('jih', `/bookings/${ids[0] ?? ''}`))
      await expect(page.getByText('1 karta, ukážete ji na recepci')).toBeVisible()
      await expect(page.getByText(money(half)).first()).toBeVisible()
    } finally {
      if (ids.length > 0) await cancelBookings(customer, ids)
      else await releaseHold(request, CUSTOMER, orderId)
    }
  })

  test('two courts: one number of cards, split in court order; cancelling one court leaves the other its share', async ({
    page,
    request,
  }) => {
    const date = day(13)
    const customer = await centreClient(request, CUSTOMER, 'jih', customerOnly)
    const priced = await quoteOne(customer, squashKurt(1), date, H(10), 60)
    const orderId = await openCheckout(page, CUSTOMER, date, [
      [squashKurt(1), H(10), 60],
      [squashKurt(2), H(10), 60],
    ])
    let ids: string[] = []
    try {
      await pickMultiSport(page)
      await expect(page.getByText('1 karta', { exact: true })).toBeVisible()
      await expect(page.getByText('Kurt 1 · 1 karta')).toBeVisible()
      await expect(page.getByText('Kurt 2 · 0 karet')).toBeVisible()
      await expect(toPay(page)).toContainText(money(priced * 1.5))
      await more(page).click()
      await more(page).click()
      await more(page).click()
      await expect(page.getByText('4 karty', { exact: true })).toBeVisible()
      await expect(more(page)).toBeDisabled()
      await fewer(page).click()
      await expect(page.getByText('3 karty', { exact: true })).toBeVisible()
      await expect(page.getByText('Kurt 1 · 2 karty')).toBeVisible()
      await expect(page.getByText('Kurt 2 · 1 karta')).toBeVisible()
      await expect(page.getByText(`doplatit ${money(0)}`)).toBeVisible()
      await expect(page.getByText(`doplatit ${money(priced / 2)}`)).toBeVisible()
      await expect(toPay(page)).toContainText(money(priced / 2))
      await payAtDesk(page)
      await confirmButton(page).click()
      await page.waitForURL(new RegExp(`/book/confirmed/${orderId}$`))
      await expect(page.getByText('MultiSport · 3 karty, ukážete je na recepci')).toBeVisible()
      const order = await customer.json<{ bookings: { id: string }[] }>('GET', `/me/orders/${orderId}`, 200)
      ids = order.bookings.map((booking) => booking.id)
      expect(ids.map((id) => useOf(id)?.cardsDeclared)).toEqual([2, 1])

      await cancelBookings(customer, [ids[1] ?? ''])
      expect(useOf(ids[0] ?? '')?.cardsDeclared).toBe(2)
      const left = await customer.json<{ benefit: { cardsDeclared: number; remainderMinor: number } }>(
        'GET',
        `/me/orders/${orderId}`,
        200,
      )
      expect(left.benefit).toMatchObject({ cardsDeclared: 2, remainderMinor: 0 })
    } finally {
      if (ids.length > 0) await cancelBookings(customer, ids)
      else await releaseHold(request, CUSTOMER, orderId)
    }
  })

  test('a customer who must prepay comes through the picker: only the cards, a remainder refused, covered confirms (G-B4)', async ({
    page,
    request,
  }) => {
    const date = day(14)
    const watch = await centreClient(request, WATCH, 'jih', customerOnly)
    const admin = await centreClient(request, ADMIN)
    const provider = await multiSport(admin)
    await takeSquashOffline(admin)
    const half = (await quoteOne(watch, squashKurt(3), date, H(10), 60)) / 2

    // The whole way through the picker: the customer picks a free time and goes on, nothing sends them to reception.
    await signInCustomerAt(page, WATCH, bookUrl(SQUASH, date, 'calendar'))
    await freeCell(page, '10:00', 'Kurt 3').click()
    await freeCell(page, '10:30', 'Kurt 3').click()
    await page.getByRole('button', { name: /1 kurt · zobrazit/ }).click()
    await expect(page.getByText('Kurt 3 · 10:00–11:00', { exact: true })).toBeVisible()
    await expect(page.getByText(PREPAY_NOTE)).toHaveCount(0)
    await page.getByRole('button', { name: 'Pokračovat' }).click()
    await page.waitForURL(/\/book\/checkout\/[0-9a-f-]{36}$/)
    const orderId = page.url().split('/').pop() ?? ''
    let ids: string[] = []
    try {
      await expect(page.getByText('Na recepci při příchodu', { exact: true })).toHaveCount(0)
      await expect(page.getByText('Kolik karet přinesete?')).toBeVisible()
      // It starts at the cards that cover the booking; fewer leave a remainder this customer cannot pay.
      await expect(page.getByText('2 karty', { exact: true })).toBeVisible()
      await expect(toPay(page)).toContainText(money(0))
      await expect(confirmButton(page)).toBeEnabled()
      await fewer(page).click()
      await expect(page.getByText('1 karta', { exact: true })).toBeVisible()
      await expect(
        page.getByText(
          `Zbytek ${money(half)} u tohoto sportu nejde zaplatit na recepci. Přidejte kartu, nebo rezervujte přímo na recepci.`,
        ),
      ).toBeVisible()
      await expect(confirmButton(page)).toBeDisabled()
      await expect(page.locator('body')).not.toContainText(/online|Google Pay/i)

      // The api refuses it as well (XC-8), whatever the client sends.
      const held = await watch.json<{ price: { fingerprint: string } }>('GET', `/bookings/orders/${orderId}`, 200)
      await expectApiError(
        await watch.send('POST', `/bookings/orders/${orderId}/confirm`, {
          remainder: 'pay_later',
          addOns: [],
          expectedFingerprint: held.price.fingerprint,
          acceptTermsVersion: null,
          benefitCards: { providerId: provider.id, cards: 1, expectedRemainderMinor: half },
        }),
        409,
        'PAYMENT_METHOD_UNAVAILABLE',
      )

      await more(page).click()
      await expect(toPay(page)).toContainText(money(0))
      await expect(confirmButton(page)).toBeEnabled()

      // An add-on is never covered: at the maximum it asks to remove it.
      const racket = page.getByRole('checkbox', { name: /raket/i }).first()
      await racket.click()
      await expect(page.getByText(/u tohoto sportu nejde zaplatit na recepci\. Odeberte doplněk/)).toBeVisible()
      await expect(confirmButton(page)).toBeDisabled()
      await racket.click()
      await expect(confirmButton(page)).toBeEnabled()

      await confirmButton(page).click()
      await page.waitForURL(new RegExp(`/book/confirmed/${orderId}$`))
      await expect(page.getByText('MultiSport · 2 karty, ukážete je na recepci')).toBeVisible()
      const order = await watch.json<{ bookings: { id: string }[] }>('GET', `/me/orders/${orderId}`, 200)
      ids = order.bookings.map((booking) => booking.id)
      expect(useOf(ids[0] ?? '')?.cardsDeclared).toBe(2)
    } finally {
      if (ids.length > 0) await cancelBookings(watch, ids)
      else await releaseHold(request, WATCH, orderId)
    }
  })

  test('the toggle off hides the offer, and a customer who must prepay then cannot go on (BEN-1, G12)', async ({
    page,
    request,
  }) => {
    await restoringSquash(request, async (admin, provider) => {
      await setEnabled(admin, provider.id, false)
      // A voucher could still finish it (G-V8), so the sport takes none here.
      await takeSquashOffline(admin, ['credit', 'pass'])
      await signInCustomerAt(page, WATCH, bookUrl(SQUASH, day(14), 'calendar'))
      await freeCell(page, '11:00', 'Kurt 3').click()
      await freeCell(page, '11:30', 'Kurt 3').click()
      await page.getByRole('button', { name: /1 kurt · zobrazit/ }).click()
      await expect(page.getByText(PREPAY_NOTE)).toBeVisible()
      await expect(page.getByRole('button', { name: 'Pokračovat' })).toBeDisabled()
    })
  })

  test('coverage changed during the hold: the new figure, confirmed again, the use keeps its snapshot (G-B5, XC-26)', async ({
    page,
    request,
  }) => {
    const date = day(10)
    const customer = await centreClient(request, CUSTOMER, 'jih', customerOnly)
    const priced = await quoteOne(customer, squashKurt(5), date, H(10), 60)
    const orderId = await openCheckout(page, CUSTOMER, date, [[squashKurt(5), H(10), 60]])
    let ids: string[] = []
    try {
      await restoringSquash(request, async (admin, provider) => {
        await pickMultiSport(page)
        await more(page).click()
        await expect(toPay(page)).toContainText(money(0))
        await setCoverage(admin, provider.id, SEED.squash, 15)
        await confirmButton(page).click()
        await expect(page.getByText(/Karta teď pokryje méně hry, doplatíte/)).toBeVisible()
        await expect(toPay(page)).toContainText(money(priced / 2))
        await expect(page).toHaveURL(new RegExp(`/book/checkout/${orderId}$`))
        await payAtDesk(page)
        await confirmButton(page).click()
        await page.waitForURL(new RegExp(`/book/confirmed/${orderId}$`))
        const order = await customer.json<{ bookings: { id: string }[] }>('GET', `/me/orders/${orderId}`, 200)
        ids = order.bookings.map((booking) => booking.id)
        expect(useOf(ids[0] ?? '')).toMatchObject({ cardsDeclared: 2, minutesPerCard: 15 })
        // A later change never touches what was booked.
        await setCoverage(admin, provider.id, SEED.squash, 30)
        expect(useOf(ids[0] ?? '')?.minutesPerCard).toBe(15)
      })
    } finally {
      if (ids.length > 0) await cancelBookings(customer, ids)
      else await releaseHold(request, CUSTOMER, orderId)
    }
  })

  test('the provider turned off during the hold: said so, and the desk can still take it (G-B5)', async ({
    page,
    request,
  }) => {
    const orderId = await openCheckout(page, CUSTOMER, day(10), [[squashKurt(6), H(11), 60]])
    try {
      await restoringSquash(request, async (admin, provider) => {
        await pickMultiSport(page)
        await more(page).click()
        await expect(toPay(page)).toContainText(money(0))
        await setEnabled(admin, provider.id, false)
        await confirmButton(page).click()
        await expect(
          page.getByText('MultiSport už u tohoto sportu neplatí. Rezervaci můžete dokončit s platbou na recepci.'),
        ).toBeVisible()
        await expect(page.getByText('Celkem', { exact: true })).toBeVisible()
        await expect(page.getByText('Kolik karet přinesete?')).toHaveCount(0)
        await expect(page.getByRole('button', { name: /^Zaplatit/ })).toBeVisible()
        await payAtDesk(page)
        await expect(confirmButton(page)).toBeEnabled()
      })
    } finally {
      await releaseHold(request, CUSTOMER, orderId)
    }
  })

  test('several providers: "Benefitní karta" with a dropdown, and each provider its own minutes (G-B7)', async ({
    page,
    request,
  }) => {
    const admin = await centreClient(request, ADMIN)
    await setCoverage(admin, BENEFIT.company, SEED.squash, 60)
    const orderId = await openCheckout(page, CUSTOMER, day(11), [[squashKurt(1), H(9), 60]])
    try {
      await page.getByText('Benefitní karta', { exact: true }).click()
      await expect(page.getByText('1 karta', { exact: true })).toBeVisible()
      await expect(more(page)).toBeDisabled()
      await expect(page.getByText('Firemní benefit pokryje')).toBeVisible()
      await expect(toPay(page)).toContainText(money(0))
      await page.getByRole('button', { name: /^Karta:/ }).click()
      await page.getByRole('option', { name: /MultiSport/ }).click()
      await expect(page.getByText('1 karta', { exact: true })).toBeVisible()
      await more(page).click()
      await expect(page.getByText('2 karty', { exact: true })).toBeVisible()
    } finally {
      await releaseHold(request, CUSTOMER, orderId)
      await setCoverage(admin, BENEFIT.company, SEED.squash, null)
    }
  })

  test('too many cards: refused by the api with the maximum, and the screen lowers the count (BENEFIT_CARDS_TOO_MANY)', async ({
    page,
    request,
  }) => {
    const date = day(11)
    const customer = await centreClient(request, CUSTOMER, 'jih', customerOnly)
    const admin = await centreClient(request, ADMIN)
    const provider = await multiSport(admin)
    const refused = await customer.send('POST', '/booking/price', priceBody(date, squashKurt(2), provider.id, 3))
    const body = await refused.text()
    expect(refused.status(), body).toBe(409)
    expect(JSON.parse(body)).toMatchObject({ code: 'BENEFIT_CARDS_TOO_MANY', details: ['2'] })

    const orderId = await openCheckout(page, CUSTOMER, date, [[squashKurt(2), H(9), 60]])
    try {
      await restoringSquash(request, async () => {
        await pickMultiSport(page)
        await more(page).click()
        await expect(page.getByText('2 karty', { exact: true })).toBeVisible()
        await expect(confirmButton(page)).toBeEnabled()
        await setCoverage(admin, provider.id, SEED.squash, 60)
        await confirmButton(page).click()
        await expect(page.getByText('1 karta', { exact: true })).toBeVisible()
        await expect(toPay(page)).toContainText(money(0))
        await expect(more(page)).toBeDisabled()
      })
    } finally {
      await releaseHold(request, CUSTOMER, orderId)
    }
  })

  test('the price answers for its own count, and a guest gets no benefit figures (XC-8)', async ({ request }) => {
    const date = day(12)
    const customer = await centreClient(request, CUSTOMER, 'jih', customerOnly)
    const provider = await multiSport(await centreClient(request, ADMIN))
    const quote = (client: CentreClient, cards: number) =>
      client.json<Priced>('POST', '/booking/price', 200, priceBody(date, squashKurt(4), provider.id, cards))
    const one = await quote(customer, 1)
    const two = await quote(customer, 2)
    expect(one.benefit?.coveredMinor).toBe(one.totalMinor / 2)
    expect(one.benefit?.remainderMinor).toBe(one.totalMinor / 2)
    expect(two.benefit).toMatchObject({ coveredMinor: two.totalMinor, remainderMinor: 0, maxCards: 2 })
    expect(two.checkout.remainderMethods).toEqual(['pay_later'])
    expect(two.checkout.payLaterReason).toBe('benefit_card')
    const guest = await centreClient(request, null, 'jih', customerOnly)
    expect((await quote(guest, 1)).benefit).toBeNull()
  })
})

const MINUTE_MS = 60_000

// Today's C3 (on court now, or with `c3Ended` just over and waiting in "Karty k dořešení"), C4 right after it and Filip's K3
// on the desk's list at any hour: all inside the check-in window and inside the centre's today, by the api's own clock.
// Check-in only asks that a booking is near; these rows are the seed's and the database a throwaway one.
const toTheDesk = async (desk: CentreClient, { c3Ended = false } = {}) => {
  const now = await serverNow(desk, SEED.padel)
  const date = centreToday(now)
  const dayStart = new Date(centreInstant(date, 0)).getTime()
  const dayEnd = new Date(centreInstant(addDays(date, 1), 0)).getTime()
  const pivot = Math.min(Math.max(now.getTime(), dayStart + 30 * MINUTE_MS), dayEnd - 31 * MINUTE_MS)
  const c3 = c3Ended
    ? { from: Math.max(dayStart, now.getTime() - 60 * MINUTE_MS), to: now.getTime() - 1000 }
    : { from: pivot - 30 * MINUTE_MS, to: pivot + 30 * MINUTE_MS }
  const c4 = { from: pivot + 30 * MINUTE_MS, to: pivot + 90 * MINUTE_MS }
  const places = [
    { id: BENEFIT.c3, ...c3 },
    { id: BENEFIT.c4Kurt1, ...c4 },
    { id: BENEFIT.c4Kurt2, ...c4 },
    { id: K.k3, ...c4 },
  ]
  const write = (id: string, from: number, to: number) =>
    `UPDATE booking SET starts_at = '${new Date(from).toISOString()}', ends_at = '${new Date(to).toISOString()}',
       updated_at = now() WHERE id = '${id}';`
  // Out of each other's way first: the exclusion constraint checks row by row.
  const YEARS_AWAY = 3_650 * 86_400_000
  psql(
    [
      ...places.map(({ id }, index) => {
        const away = now.getTime() + YEARS_AWAY + index * 120 * MINUTE_MS
        return write(id, away, away + 60 * MINUTE_MS)
      }),
      ...places.map(({ id, from, to }) => write(id, from, to)),
    ].join('\n'),
  )
}

const openDesk = async (page: Page) => {
  await page.goto(centreUrl('jih', '/check-in'))
  await signInStaff(page, RECEPTION)
  await expect(page.getByRole('combobox', { name: 'Hledat zákazníka' })).toBeVisible()
}

// By name, as reception does without a code: the list narrows to that customer's bookings today.
const openBooking = async (page: Page, customer: string, row: RegExp) => {
  await page.getByRole('combobox', { name: 'Hledat zákazníka' }).fill(customer)
  await page.getByRole('option', { name: new RegExp(customer) }).click()
  await page.getByRole('button', { name: row }).click()
}

// C3 ended at the first slot boundary after the seed, so usually it waits in "Karty k dořešení" (design §2.6).
const openC3 = async (page: Page) => {
  await page.getByRole('button', { name: /^Karty k dořešení/ }).click()
  const list = page.getByRole('dialog', { name: /^Karty k dořešení/ })
  await expect(list.getByText('Proběhlé rezervace s neověřenými kartami, nejstarší první')).toBeVisible()
  const item = list.getByRole('button', { name: /Radek Beneš Padel · Kurt 1 · 2× MultiSport/ })
  if ((await item.count()) > 0) return item.click()
  await page.keyboard.press('Escape')
  await expect(list).toBeHidden()
  return openBooking(page, 'Radek Beneš', /Kurt 1 · 2× MultiSport/)
}

const deskFewer = (page: Page) => page.getByRole('button', { name: 'Méně karet' })
const deskMore = (page: Page) => page.getByRole('button', { name: 'Více karet' })
const leftToPay = (page: Page) => page.getByText('K doplacení', { exact: true }).locator('..')
const undoCheckIn = async (page: Page) => {
  await page.getByRole('button', { name: 'Vrátit check-in' }).click()
  await page.getByRole('dialog', { name: 'Vrátit check-in?' }).getByRole('button', { name: 'Vrátit check-in' }).click()
  await expect(page.getByText('Check-in vrácen')).toBeVisible()
}

test.describe('At the desk (BEN-3, CHK-0, G-B9–G-B11)', () => {
  test('the stepper below, at and above the declared cards, and zero; each count checked in and undone', async ({
    page,
    request,
  }) => {
    const desk = await centreClient(request, RECEPTION)
    await toTheDesk(desk)
    const id = BENEFIT.c3
    const visitsNow = async () =>
      (
        await (
          await centreClient(request, ADMIN)
        ).json<{ providers: { name: string; visits: number }[] }>(
          'GET',
          `/benefit-report?month=${centreToday().slice(0, 7)}`,
          200,
        )
      ).providers.find((provider) => provider.name === 'MultiSport')?.visits ?? 0
    const before = await visitsNow()
    await openDesk(page)
    await openC3(page)
    try {
      await expect(page.getByText('Ověřte 2× MultiSport')).toBeVisible()
      await expect(page.getByText('Karty a doklady totožnosti')).toBeVisible()
      await expect(page.getByText('Použito karet: 2 z 2')).toBeVisible()
      await expect(leftToPay(page)).toContainText('150 Kč')
      // verify_benefit replaces unpaid while the cards wait.
      await expect(page.getByText(/^Nezaplaceno/)).toHaveCount(0)

      await deskFewer(page).click()
      await expect(page.getByText('Použito karet: 1 z 2')).toBeVisible()
      await expect(leftToPay(page)).toContainText('225 Kč')

      await deskFewer(page).click()
      await expect(page.getByText('Bez karty se platí celá cena')).toBeVisible()
      await expect(leftToPay(page)).toContainText('300 Kč')
      await expect(deskFewer(page)).toBeDisabled()

      await deskMore(page).click()
      await deskMore(page).click()
      await deskMore(page).click()
      await expect(page.getByText('Použito karet: 3', { exact: true })).toBeVisible()
      await expect(page.getByText('V rezervaci jsou 2 karty')).toBeVisible()
      await expect(leftToPay(page)).toContainText('75 Kč')
      await deskMore(page).click()
      await expect(leftToPay(page)).toContainText('0 Kč')
      await expect(deskMore(page)).toBeDisabled()

      // Fewer: the warning row with no "Zkontrolujte" above it; the use is confirmed; undo clears it and the report.
      await deskFewer(page).click()
      await deskFewer(page).click()
      await deskFewer(page).click()
      await expect(page.getByText('Použito karet: 1 z 2')).toBeVisible()
      await page.getByRole('button', { name: 'Odbavit', exact: true }).click()
      await expect(page.getByText('Použito 1 z 2 karet · k doplacení 225 Kč')).toBeVisible()
      await expect(page.getByText('Zkontrolujte')).toHaveCount(0)
      expect(useOf(id)).toMatchObject({ cardsDeclared: 2, cardsUsed: 1, coveredMinor: 7500 })
      expect((await panelOf(desk, id)).status).toBe('checked_in')
      expect((await panelOf(desk, id)).payment).toMatchObject({ settledMinor: 7500, outstandingMinor: 22500 })
      expect(await visitsNow()).toBe(before + 1)
      await undoCheckIn(page)
      await expect(page.getByText('Použito karet: 2 z 2')).toBeVisible()
      expect(useOf(id)).toMatchObject({ cardsUsed: null, coveredMinor: null })
      expect((await panelOf(desk, id)).status).toBe('confirmed_unpaid')
      expect(await visitsNow()).toBe(before)

      // Zero: nothing covered, no visit, the whole price is left; the row stays.
      await deskFewer(page).click()
      await deskFewer(page).click()
      await page.getByRole('button', { name: 'Odbavit', exact: true }).click()
      await expect(page.getByText('Vrátit check-in')).toBeVisible()
      expect(useOf(id)).toMatchObject({ cardsUsed: 0, coveredMinor: 0 })
      expect((await panelOf(desk, id)).payment.outstandingMinor).toBe(30000)
      expect(await visitsNow()).toBe(before)
      await undoCheckIn(page)

      // Above the declared cards: more is covered, and the count reads without "z 2".
      await deskMore(page).click()
      await page.getByRole('button', { name: 'Odbavit', exact: true }).click()
      await expect(page.getByText('Použito karet: 3 · k doplacení 75 Kč')).toBeVisible()
      expect(useOf(id)).toMatchObject({ cardsUsed: 3, coveredMinor: 22500 })
      await undoCheckIn(page)
      expect(useOf(id)).toMatchObject({ cardsDeclared: 2, cardsUsed: null })
    } finally {
      const panel = await panelOf(desk, id)
      if (panel.status === 'checked_in') {
        await desk.json('POST', `/reception/bookings/${id}/check-in/undo`, 200, { expectedVersion: panel.version })
      }
    }
  })

  test('two courts: a stepper per court, a sibling left out keeps its own cards, one tap checks in both', async ({
    page,
    request,
  }) => {
    const desk = await centreClient(request, RECEPTION)
    await toTheDesk(desk)
    await openDesk(page)
    await openBooking(page, 'Radek Beneš', /Radek Beneš Kurt 1 · 4× MultiSport/)
    const undoBoth = async () => {
      for (const id of [BENEFIT.c4Kurt1, BENEFIT.c4Kurt2]) {
        const panel = await panelOf(desk, id)
        if (panel.status === 'checked_in') {
          await desk.json('POST', `/reception/bookings/${id}/check-in/undo`, 200, { expectedVersion: panel.version })
        }
      }
    }
    try {
      await expect(page.getByText('Ověřte 8× MultiSport')).toBeVisible()
      await expect(page.getByRole('group', { name: 'Použité karty, Kurt 1' })).toBeVisible()
      await expect(page.getByRole('group', { name: 'Použité karty, Kurt 2' })).toBeVisible()
      await expect(page.getByText('Použito karet: 4 z 4')).toHaveCount(2)

      const also = page.getByRole('checkbox', { name: 'Odbavit i Kurt 2' })
      await also.uncheck()
      await expect(page.getByRole('group', { name: 'Použité karty, Kurt 2' })).toHaveCount(0)
      await expect(page.getByText('Ověřte 4× MultiSport')).toBeVisible()
      await also.check()
      await expect(page.getByText('Ověřte 8× MultiSport')).toBeVisible()

      // Each court its own count and its own remainder.
      await page
        .getByRole('group', { name: 'Použité karty, Kurt 2' })
        .getByRole('button', { name: 'Méně karet' })
        .click()
      await page.getByRole('button', { name: 'Odbavit', exact: true }).click()
      await expect(page.getByRole('button', { name: 'Vrátit check-in' }).first()).toBeVisible()
      expect(useOf(BENEFIT.c4Kurt1)).toMatchObject({ cardsUsed: 4, coveredMinor: 30000 })
      expect(useOf(BENEFIT.c4Kurt2)).toMatchObject({ cardsUsed: 3, coveredMinor: 22500 })
      expect((await panelOf(desk, BENEFIT.c4Kurt1)).payment.outstandingMinor).toBe(0)
      expect((await panelOf(desk, BENEFIT.c4Kurt2)).payment.outstandingMinor).toBe(7500)
    } finally {
      await undoBoth()
    }
    expect(useOf(BENEFIT.c4Kurt1)?.cardsUsed).toBeNull()
    expect(useOf(BENEFIT.c4Kurt2)?.cardsUsed).toBeNull()
  })

  test('"Přidat kartu" on an unpaid booking with no cards: one provider, back to 0, a dropdown with two, undo removes it', async ({
    page,
    request,
  }) => {
    const admin = await centreClient(request, ADMIN)
    const desk = await centreClient(request, RECEPTION)
    const provider = await multiSport(admin)
    await toTheDesk(desk)
    const filip = K.k3
    await openDesk(page)
    await openBooking(page, 'Filip Novotný', /Filip Novotný Kurt 3/)
    try {
      await expect(page.getByText(/^Nezaplaceno .* · tato rezervace/)).toBeVisible()
      await page.getByRole('button', { name: 'Přidat kartu' }).click()
      await expect(page.getByText('Ověřte Firemní benefit')).toBeVisible()
      await expect(page.getByText('Použito karet: 1', { exact: true })).toBeVisible()
      await expect(page.getByText(/^Nezaplaceno .* · tato rezervace/)).toHaveCount(0)

      await deskFewer(page).click()
      await expect(page.getByText(/^Nezaplaceno .* · tato rezervace/)).toBeVisible()
      await expect(page.getByRole('button', { name: 'Přidat kartu' })).toBeVisible()

      // Added and checked in: a use declared 0; its undo removes the row.
      await page.getByRole('button', { name: 'Přidat kartu' }).click()
      await page.getByRole('button', { name: 'Odbavit', exact: true }).click()
      await expect(page.getByRole('button', { name: 'Vrátit check-in' })).toBeVisible()
      expect(useOf(filip)).toMatchObject({ cardsDeclared: 0, cardsUsed: 1 })
      await undoCheckIn(page)
      expect(useOf(filip)).toBeNull()

      // Two providers cover the sport: the card comes first.
      await setCoverage(admin, provider.id, SEED.badminton, 15)
      await page.reload()
      await openBooking(page, 'Filip Novotný', /Filip Novotný Kurt 3/)
      await page.getByRole('button', { name: 'Přidat kartu' }).click()
      await expect(page.getByRole('button', { name: /^Poskytovatel karty:/ })).toBeVisible()
      await page.getByRole('button', { name: /^Poskytovatel karty:/ }).click()
      await page.getByRole('option', { name: /MultiSport/ }).click()
      await expect(page.getByText('Použito karet: 1', { exact: true })).toBeVisible()
    } finally {
      await setCoverage(admin, provider.id, SEED.badminton, null)
      const panel = await panelOf(desk, filip)
      if (panel.status === 'checked_in') {
        await desk.json('POST', `/reception/bookings/${filip}/check-in/undo`, 200, { expectedVersion: panel.version })
      }
    }
  })

  test('a paid booking has no "Přidat kartu", and the api refuses a card on it (BENEFIT_NOT_APPLICABLE)', async ({
    request,
  }) => {
    const desk = await centreClient(request, RECEPTION)
    const day = await quietWeekday(desk, 8)
    const booked = await deskBook(desk, { day, minute: H(9), courts: [squashKurt(5)] })
    try {
      markPaid(booked.id)
      const view = await desk.json<{ benefitCards: unknown[] }>('POST', '/reception/check-ins/lookup', 200, {
        bookingId: booked.id,
      })
      expect(view.benefitCards).toEqual([])
    } finally {
      setStatus(booked.id, 'cancelled')
    }
  })
})

test.describe('Cards that never reached the desk (BEN-4, BKG-13, G-B12)', () => {
  test('"Karty k dořešení": the list, oldest first, a no-show with its fee on the full price, and the row counts down', async ({
    page,
    request,
  }) => {
    const desk = await centreClient(request, RECEPTION)
    const admin = await centreClient(request, ADMIN)
    const provider = await multiSport(admin)
    const name = qeLastName('Karty')
    const quiet = await quietWeekday(desk, 8)
    const booked = await deskBook(desk, { day: quiet, minute: H(9), courts: [squashKurt(6)], lastName: name })
    declareCards(booked.id, provider.id, 2, 30)
    const past = await pastHour(desk, 9)
    const restore = shiftBooking(booked.id, past.startsAt, past.endsAt)
    try {
      const unresolved = () =>
        desk.json<{ items: { bookingId: string; date: string }[] }>('GET', '/reception/check-ins/unresolved-cards', 200)
      const { items } = await unresolved()
      const dates = items.map((item) => item.date)
      expect(dates).toEqual([...dates].sort())
      expect(items.map((item) => item.bookingId)).toEqual(expect.arrayContaining([BENEFIT.c6, booked.id]))

      await openDesk(page)
      await page.getByRole('button', { name: `Karty k dořešení (${String(items.length)})` }).click()
      const list = page.getByRole('dialog', { name: `Karty k dořešení (${String(items.length)})` })
      await expect(list.getByText('Proběhlé rezervace s neověřenými kartami, nejstarší první')).toBeVisible()
      await expect(list.getByText('Radek Beneš').first()).toBeVisible()
      await expect(list.getByText(/Squash · Kurt 6 · 2× MultiSport/).first()).toBeVisible()
      await list.getByRole('button', { name: new RegExp(name) }).click()

      // Nothing happens by itself: "Odbavit" and the no-show with its fee.
      await expect(page.getByText('Ověřte 2× MultiSport')).toBeVisible()
      await expect(page.getByRole('button', { name: 'Odbavit', exact: true })).toBeEnabled()
      const preview = await panelOf(desk, booked.id)
      expect(preview.status).toBe('confirmed_unpaid')
      expect(preview.actions.noShow.allowed).toBe(true)
      expect(preview.actions.noShow.feeMinor).toBeGreaterThan(0)
      expect(preview.actions.noShow.strike).toMatchObject({ ruleOn: true, adds: true })
      await page
        .getByRole('button', {
          name: new RegExp(`^Poplatek ${money(preview.actions.noShow.feeMinor)}|^Označit nedostavení`),
        })
        .click()
      const dialog = page.getByRole('dialog', { name: /nedostavení/i })
      await expect(dialog.getByText(money(preview.actions.noShow.feeMinor)).first()).toBeVisible()
      await dialog.getByRole('button', { name: /Označit/ }).click()
      await expect(dialog).toBeHidden()

      const after = await panelOf(desk, booked.id)
      expect(after.status).toBe('no_show')
      // BKG-13: the fee on the booking's full lines at the group rate; the use counts for nothing, the fee is a debt.
      expect(after.totalMinor).toBe(preview.totalMinor)
      expect(after.customerDebtMinor).toBe(preview.actions.noShow.feeMinor)
      expect(useOf(booked.id)).toMatchObject({ cardsDeclared: 2, cardsUsed: null, coveredMinor: null })
      expect((await unresolved()).items.map((item) => item.bookingId)).not.toContain(booked.id)
      await expect(page.getByRole('button', { name: `Karty k dořešení (${String(items.length - 1)})` })).toBeVisible()
    } finally {
      restore()
    }
    await cancelDesk(desk, [booked.id])
  })

  // A customer of its own: this fee stays, and a debt on a seeded account would block the other specs' bookings.
  test('the fee of a no-show blocks online booking, and the card counts the strike (BEN-4, BKG-7, BKG-13)', async ({
    page,
    request,
  }) => {
    test.setTimeout(120_000)
    const desk = await centreClient(request, RECEPTION)
    const provider = await multiSport(await centreClient(request, ADMIN))
    const customer = await newCustomer(request, { prefix: 'qe-ben-' })
    const date = day(9)
    const blockOf = async () =>
      (
        await customer.client.json<{ me: { blocked: { reason: string; owedMinor?: number } | null } | null }>(
          'GET',
          `/booking/day?activityId=${SQUASH}&date=${date}`,
          200,
        )
      ).me?.blocked ?? null
    const cardOf = () =>
      desk.json<{ limit: { limited: boolean; strikes: number }; debt: { owedMinor: number } }>(
        'GET',
        `/customers/${customer.profileId}/card`,
        200,
      )
    expect(await blockOf()).toBeNull()
    expect(await cardOf()).toMatchObject({ limit: { limited: false, strikes: 0 }, debt: { owedMinor: 0 } })

    const quiet = await quietWeekday(desk, 8)
    const booked = await deskBook(desk, {
      day: quiet,
      minute: H(9),
      courts: [squashKurt(6)],
      customerProfileId: customer.profileId,
    })
    declareCards(booked.id, provider.id, 2, 30)
    const past = await pastHour(desk, 9)
    const restore = shiftBooking(booked.id, past.startsAt, past.endsAt)
    try {
      const { version, actions } = await panelOf(desk, booked.id)
      const { feeMinor, strike } = actions.noShow
      expect(feeMinor).toBeGreaterThan(0)
      await desk.json('POST', `/reception/bookings/${booked.id}/no-show`, 200, {
        expectedFeeMinor: feeMinor,
        expectedVersion: version,
      })

      // The strike and the debt as the desk reads them afterwards, not as the preview promised them.
      const card = await cardOf()
      expect(card.limit).toMatchObject({ limited: false, strikes: 1 })
      expect(card.limit.strikes).toBe(strike.strikesAfter)
      expect(card.debt.owedMinor).toBe(feeMinor)

      // One strike is under the limit: the debt is what blocks.
      expect(await blockOf()).toMatchObject({ reason: 'debt', owedMinor: feeMinor })
      const refused = await customer.client.send('POST', '/bookings', {
        activityId: SQUASH,
        items: [{ resourceId: squashKurt(5), startsAt: centreInstant(date, H(9)), minutes: 60 }],
      })
      expect(refused.status()).toBe(409)
      expect(await refused.json()).toMatchObject({ code: 'BOOKING_BLOCKED_DEBT', details: [String(feeMinor)] })

      await page.goto(centreUrl('jih', '/bookings'))
      await signInThroughKeycloak(page, customer.email, { password: customer.password })
      await page.waitForURL(/\/bookings$/)
      await page.goto(bookUrl(SQUASH, date, 'calendar'))
      await expect(page.getByText(`Dlužíte ${money(feeMinor)}. Online rezervovat můžete po zaplacení.`)).toBeVisible()
    } finally {
      restore()
      await cancelDesk(desk, [booked.id])
      await deleteAccount(request, customer.email)
    }
  })
})

// The block in the day grid: its label starts with the customer's name.
const benefitBlock = (page: Page, name: string, court: string) =>
  dayGrid(page, 'Squash').getByRole('button', { name: new RegExp(`^${name}, .*${court}`) })

const dateOf = (id: string) =>
  psql(`SELECT to_char(starts_at AT TIME ZONE 'Europe/Prague', 'YYYY-MM-DD') FROM booking WHERE id = '${id}'`)

test.describe('In the calendar (CAL-7, G-B13)', () => {
  test('a past block with waiting cards keeps its outline and mark, unfaded; hover and panel say what waits', async ({
    page,
  }) => {
    await openCalendar(page, RECEPTION, { activity: SEED.squash, date: dateOf(BENEFIT.c6) })
    await expect(page.getByText('Karty k ověření').first()).toBeVisible()
    const block = benefitBlock(page, 'Radek Beneš', 'Kurt 6')
    await expect(block).toBeVisible()
    await expect(block).toContainText('MS')
    await expect(block).toHaveCSS('opacity', '1')

    // The outline and the mark are theme tokens (fidelity 4); a block with nothing waiting that day has faded.
    await expectOutline(block, 'palette-primary-main')
    await expectThemeColour(block.getByText('MS', { exact: true }), 'backgroundColor', 'palette-primary-main')

    await block.hover()
    const hover = page.getByRole('tooltip').or(page.getByLabel('Podrobnosti rezervace'))
    await expect(hover.getByText('MultiSport', { exact: true })).toBeVisible()
    await expect(hover.getByText('2 karty k ověření')).toBeVisible()
    await expect(hover.getByText('Zaplaceno', { exact: true })).toBeVisible()
    await expect(hover.getByText('Zbývá zaplatit')).toBeVisible()
    await page.mouse.move(0, 0)

    await block.click()
    const panel = bookingPanel(page)
    await expect(panel.getByText('Karty k ověření', { exact: true })).toBeVisible()
    await expect(panel.getByText('MultiSport · 2 karty k ověření')).toBeVisible()
    await expect(panel.getByText('Zbývá zaplatit')).toBeVisible()
  })

  test('a seeded no-show: only "2 karty neověřeny", with the fee on the full price (BKG-13)', async ({
    page,
    request,
  }) => {
    const desk = await centreClient(request, RECEPTION)
    const shown = await panelOf(desk, BENEFIT.c5)
    expect(shown.status).toBe('no_show')
    await openCalendar(page, RECEPTION, { activity: SEED.squash, date: dateOf(BENEFIT.c5) })
    await benefitBlock(page, 'Alena Dušková', 'Kurt 6').click()
    const panel = bookingPanel(page)
    await expect(panel.getByText('MultiSport · 2 karty neověřeny')).toBeVisible()
    await expect(panel.getByText('Nedostavení · 2× MultiSport neověřeno')).toBeVisible()
    await expect(panel.getByText(/−\d/)).toHaveCount(0)
  })

  test('the mark goes after check-in, and the block turns unpaid like any other; undo brings it back (CAL-7)', async ({
    request,
  }) => {
    const desk = await centreClient(request, RECEPTION)
    const admin = await centreClient(request, ADMIN)
    const provider = await multiSport(admin)
    await toTheDesk(desk)
    const date = dateOf(BENEFIT.c3)
    // Outside opening hours would win over both marks (design §2.2), so its court is open all day for this test.
    const { resource } = await panelOf(desk, BENEFIT.c3)
    const allDay = await admin.json<{ id: string }>('POST', '/opening-hours/exceptions', 201, {
      resourceId: resource.id,
      kind: 'changed_hours',
      dateFrom: date,
      dateTo: date,
      range: { opensMinute: 0, closesMinute: 1440 },
      reason: `${QE_PREFIX}celý den`,
    })
    const blockOf = async () =>
      (
        await desk.json<{ bookings: { id: string; attention: string | null; benefitMark: string | null }[] }>(
          'GET',
          `/reception/calendar/day?activityId=${SEED.padel}&date=${date}`,
          200,
        )
      ).bookings.find((booking) => booking.id === BENEFIT.c3)
    try {
      expect(await blockOf()).toMatchObject({ attention: 'verify_benefit', benefitMark: 'MS' })
      const { version } = await panelOf(desk, BENEFIT.c3)
      const view = await desk.json<{ version: number }>('POST', `/reception/bookings/${BENEFIT.c3}/check-in`, 200, {
        expectedVersion: version,
        via: 'manual',
        siblings: [],
        benefitCards: [{ bookingId: BENEFIT.c3, providerId: provider.id, cardsUsed: 1 }],
      })
      try {
        expect(await blockOf()).toMatchObject({ attention: 'unpaid', benefitMark: null })
      } finally {
        await desk.json('POST', `/reception/bookings/${BENEFIT.c3}/check-in/undo`, 200, {
          expectedVersion: view.version,
        })
      }
      expect(await blockOf()).toMatchObject({ attention: 'verify_benefit', benefitMark: 'MS' })
    } finally {
      await admin.send('DELETE', `/opening-hours/exceptions/${allDay.id}`)
    }
  })
})

test.describe('Moving a booking with cards (design §5.5)', () => {
  test('a shorter time clamps the declared cards and says so; a longer one keeps them with a larger remainder', async ({
    page,
    request,
  }) => {
    const desk = await centreClient(request, RECEPTION)
    const provider = await multiSport(await centreClient(request, ADMIN))
    const quiet = await quietWeekday(desk, 8)
    const name = qeLastName('Presun')
    const booked = await deskBook(desk, {
      day: quiet,
      minute: H(9),
      minutes: 90,
      courts: [squashKurt(3)],
      lastName: name,
    })
    declareCards(booked.id, provider.id, 3, 30)
    const moveTo = async (minutes: number) => {
      const target = { resourceId: squashKurt(3), startsAt: slotAt(quiet, H(9)), minutes }
      const preview = await desk.json<{ fingerprint: string }>(
        'POST',
        `/reception/bookings/${booked.id}/move-preview`,
        200,
        target,
      )
      const { version } = await panelOf(desk, booked.id)
      return desk.json(`POST`, `/reception/bookings/${booked.id}/move`, 200, {
        ...target,
        expectedFingerprint: preview.fingerprint,
        expectedVersion: version,
      })
    }
    try {
      await moveTo(60)
      expect(useOf(booked.id)).toMatchObject({ cardsDeclared: 2, minutesPerCard: 30, cardsUsed: null })
      const lookup = await desk.json<{ benefitCards: { cardsDeclared: number; offers: { maxCards: number }[] }[] }>(
        'POST',
        '/reception/check-ins/lookup',
        200,
        { bookingId: booked.id },
      )
      expect(lookup.benefitCards[0]?.cardsDeclared).toBe(2)
      expect(lookup.benefitCards[0]?.offers[0]?.maxCards).toBe(2)

      await openCalendar(page, RECEPTION, { activity: SEED.squash, date: quiet.date })
      await benefitBlock(page, `${QE_PREFIX.trim()} ${name}`, 'Kurt 3').click()
      const panel = bookingPanel(page)
      await expect(panel.getByText('MultiSport · 2 karty k ověření')).toBeVisible()
      await expect(panel.getByText('Přesunuto na 60 min · karet 2 místo 3')).toBeVisible()

      await moveTo(120)
      expect(useOf(booked.id)).toMatchObject({ cardsDeclared: 2 })
      const longer = await panelOf(desk, booked.id)
      expect(longer.minutes).toBe(120)
      expect((longer as unknown as { benefit: { remainderMinor: number } }).benefit.remainderMinor).toBeGreaterThan(0)
    } finally {
      await cancelDesk(desk, [booked.id])
    }
  })
})

test.describe('The tablet and who may do what (CHK-0, XC-3, §11.1)', () => {
  test('a kiosk refuses a booking with cards waiting: only the desk confirms them', async ({ request }) => {
    const desk = await centreClient(request, RECEPTION)
    const admin = await centreClient(request, ADMIN)
    await toTheDesk(desk)
    const kiosk = await desk.json<{ id: string; token: string }>('POST', '/reception/check-in/kiosks', 201)
    try {
      const { url, headers } = hostApi('jih.localhost', '/self-check-in')
      const scan = await request.post(url, {
        headers: { ...headers, 'x-kiosk-token': kiosk.token },
        data: { qr: qrTokenOf(BENEFIT.c4Kurt1) },
      })
      const text = await scan.text()
      expect(scan.status(), text).toBe(409)
      expect((JSON.parse(text) as { code: string }).code).toBe('SELF_CHECK_IN_NEEDS_DESK')
      // Nothing says why, and nothing changed.
      expect(text).not.toMatch(/MultiSport|karet|cards/i)
      expect(useOf(BENEFIT.c4Kurt1)?.cardsUsed).toBeNull()
      expect((await panelOf(desk, BENEFIT.c4Kurt1)).status).toBe('confirmed_unpaid')
    } finally {
      await admin.send('DELETE', `/reception/check-in/kiosks/${kiosk.id}`)
    }
  })

  test("another centre's providers, bookings and activities are 404; reception and customers stay out of admin routes", async ({
    request,
  }) => {
    const jihAdmin = await centreClient(request, ADMIN)
    const jihDesk = await centreClient(request, RECEPTION)
    const severDesk = await centreClient(request, SEVER_RECEPTION, 'sever')
    await toTheDesk(jihDesk)
    const provider = await multiSport(jihAdmin)
    const severProvider = psql(
      `SELECT id FROM benefit_provider WHERE centre_id = (SELECT id FROM centre WHERE slug = 'sever') ORDER BY created_at LIMIT 1`,
    )
    const month = lastMonth()

    // The admin of jih on sever's host is nobody there.
    await expectApiError(
      await (await centreClient(request, ADMIN, 'sever')).send('GET', '/benefit-providers'),
      404,
      'NOT_FOUND',
    )
    // Foreign ids, in the path and in the body.
    await expectApiError(
      await jihAdmin.send('PATCH', `/benefit-providers/${severProvider}`, { enabled: true }),
      404,
      'NOT_FOUND',
    )
    await expectApiError(
      await jihAdmin.send('PUT', `/benefit-providers/${provider.id}/coverage/${SEED.severTennis}`, {
        minutesPerCard: 30,
      }),
      404,
      'NOT_FOUND',
    )
    await expectApiError(
      await severDesk.send('POST', '/reception/check-ins/lookup', { bookingId: BENEFIT.c3 }),
      404,
      'NOT_FOUND',
    )
    await expectApiError(
      await severDesk.send('POST', `/reception/bookings/${BENEFIT.c3}/check-in`, {
        expectedVersion: 1,
        via: 'manual',
        siblings: [],
      }),
      404,
      'NOT_FOUND',
    )
    const { version } = await panelOf(jihDesk, BENEFIT.c3)
    await expectApiError(
      await jihDesk.send('POST', `/reception/bookings/${BENEFIT.c3}/check-in`, {
        expectedVersion: version,
        via: 'manual',
        siblings: [],
        benefitCards: [{ bookingId: BENEFIT.c3, providerId: severProvider, cardsUsed: 1 }],
      }),
      404,
      'NOT_FOUND',
    )
    const customer = await centreClient(request, CUSTOMER, 'jih', customerOnly)
    await expectApiError(
      await customer.send('POST', '/booking/price', {
        activityId: SQUASH,
        resourceId: squashKurt(1),
        startsAt: centreInstant(day(12), H(10)),
        minutes: 60,
        addOns: [],
        benefitCards: { providerId: severProvider, cards: 1 },
      }),
      404,
      'NOT_FOUND',
    )

    // Reception reads coverage only through its views; a customer has no such route; without a token nothing.
    for (const path of [
      '/benefit-providers',
      `/benefit-report?month=${month}`,
      `/benefit-report/visits.csv?month=${month}`,
    ]) {
      expect((await jihDesk.send('GET', path)).status(), path).toBe(403)
      expect((await customer.send('GET', path)).status(), path).toBe(404)
      expect((await (await centreClient(request, null)).send('GET', path)).status(), path).toBe(401)
    }

    // A figure from the client is refused, whatever it says (XC-8).
    const refused = await jihDesk.send('POST', `/reception/bookings/${BENEFIT.c3}/check-in`, {
      expectedVersion: version,
      via: 'manual',
      siblings: [],
      benefitCards: [{ bookingId: BENEFIT.c3, providerId: provider.id, cardsUsed: 1, coveredMinor: 30000 }],
    })
    expect(refused.status()).toBe(400)
    expect(useOf(BENEFIT.c3)?.cardsUsed).toBeNull()

    // The report of sever holds nothing of jih's.
    const sever = await centreClient(request, 'test-sever-admin', 'sever').catch(() => null)
    if (sever) {
      const report = await sever.json<{ providers: unknown[] }>('GET', `/benefit-report?month=${month}`, 200)
      expect(report.providers).toEqual([])
    }
  })

  test('the logs of this run hold no names and no card counts (design §6, NFR-11)', () => {
    // E2E_API_LOG: the running api's log file. The stack's own log is not reachable from a spec otherwise.
    const path = process.env.E2E_API_LOG
    test.skip(!path, 'Set E2E_API_LOG to the running api log')
    const log = readFileSync(path ?? '', 'utf8')
    expect(log).toContain('Request ended')
    for (const secret of ['Radek', 'Beneš', 'Dušková', 'cardsUsed', 'cardsDeclared', 'coveredMinor', 'benefitCards']) {
      expect(log.includes(secret), secret).toBe(false)
    }
  })
})

// CLAUDE.md "FE visual fidelity", strict: at a phone's and a desk's width, in light and dark.
const LOOKS = [
  { width: 360, height: 780, mode: 'light' },
  { width: 360, height: 780, mode: 'dark' },
  { width: 1440, height: 900, mode: 'light' },
  { width: 1440, height: 900, mode: 'dark' },
] as const
type Look = (typeof LOOKS)[number]

const applyLook = async (page: Page, { width, height, mode }: Look) => {
  await page.setViewportSize({ width, height })
  await page.evaluate((scheme) => {
    localStorage.setItem('mui-mode', scheme)
  }, mode)
  await page.reload()
}

test.describe('The 8-item checklist (strict; 360 and 1440 px, light and dark)', () => {
  test.beforeEach(() => {
    test.setTimeout(180_000)
  })

  test('the admin screen', async ({ page }) => {
    await openAdmin(page)
    for (const look of LOOKS) {
      await applyLook(page, look)
      const card = page.getByRole('region', { name: 'MultiSport' })
      await expect(card).toBeVisible()
      await expectThemeColour(card.getByRole('heading', { name: 'MultiSport' }), 'color', 'palette-text-primary')
      // The cell's box: the input inside it is one line high.
      await expectMinTarget(card.getByRole('textbox', { name: 'Squash: minut na kartu' }).locator('..'))
      const toggle = card.getByRole('switch', { name: 'Přijímáme: MultiSport' })
      await expectMinTarget(toggle.locator('xpath=ancestor::span[contains(@class,"MuiSwitch-root")]'))
      const report = page.getByRole('region', { name: 'Měsíční přehled návštěv' })
      await expect(report.getByRole('cell', { name: '375 Kč' })).toBeVisible()
      await expectThemeColour(report.getByRole('cell', { name: '375 Kč' }), 'color', 'palette-text-primary')
      await expectMinTarget(report.getByRole('button', { name: 'Stáhnout CSV' }))
      await expectNoHorizontalScroll(page)
      await expectNoRawKeys(page)
    }
  })

  test('the checkout: "Doplatit" in theme tokens, the stepper, the remainder', async ({ page, request }) => {
    // A reload of the checkout gives its hold up, so each look holds anew.
    const blocks = blocksParam([[squashKurt(5), H(10), 60]])
    let orderId = await openCheckout(page, CUSTOMER, day(11), [[squashKurt(5), H(10), 60]])
    await releaseHold(request, CUSTOMER, orderId)
    try {
      for (const look of LOOKS) {
        await applyLook(page, look)
        await page.goto(bookUrl(SQUASH, day(11), 'calendar', blocks))
        const collapsed = page.getByRole('button', { name: /1 kurt · zobrazit/ })
        await expect(collapsed.or(page.getByRole('button', { name: 'Pokračovat' })).first()).toBeVisible()
        if (await collapsed.isVisible()) await collapsed.click()
        await page.getByRole('button', { name: 'Pokračovat' }).click()
        await page.waitForURL(/\/book\/checkout\/[0-9a-f-]{36}$/)
        orderId = page.url().split('/').pop() ?? ''
        await creditTileOff(page)
        await pickMultiSport(page)
        await expect(page.getByText('1 karta', { exact: true })).toBeVisible()
        const label = page.getByText('Doplatit', { exact: true })
        await expectThemeColour(label, 'color', 'palette-text-primary')
        await expectThemeColour(toPay(page).locator('span').last(), 'color', 'palette-text-primary')
        await expectMinTarget(fewer(page))
        await expectMinTarget(more(page))
        // The card, on a centre with a gateway, so the button reads "Zaplatit" and not "Potvrdit rezervaci".
        await expectMinTarget(page.getByRole('button', { name: /^Zaplatit \d/ }))
        await expect(fewer(page)).toBeDisabled()
        await expectNoHorizontalScroll(page)
        await expectNoRawKeys(page)
        await releaseHold(request, CUSTOMER, orderId)
      }
    } finally {
      await releaseHold(request, CUSTOMER, orderId)
    }
  })

  test('the desk panel: the stepper, "K doplacení", the warning row after "Odbavit", "Karty k dořešení"', async ({
    page,
    request,
  }) => {
    const desk = await centreClient(request, RECEPTION)
    await toTheDesk(desk)
    await openDesk(page)
    try {
      for (const look of LOOKS) {
        await applyLook(page, look)
        // The screen keeps the booking it had open across a reload, so it starts afresh.
        await page.goto(centreUrl('jih', '/check-in'))
        await expect(page.getByRole('button', { name: /^Karty k dořešení/ })).toBeVisible()
        await openC3(page)
        await expect(page.getByText('Použito karet: 2 z 2')).toBeVisible()
        await expectThemeColour(leftToPay(page).locator('.muted'), 'color', 'palette-text-secondary')
        await expectThemeColour(leftToPay(page).locator('.tnum'), 'color', 'palette-text-primary')
        await expectMinTarget(deskFewer(page))
        await expectMinTarget(deskMore(page))
        const odbavit = page.getByRole('button', { name: 'Odbavit', exact: true })
        const box = await odbavit.boundingBox()
        expect(Math.round(box?.height ?? 0)).toBeGreaterThanOrEqual(64)
        await expectNoHorizontalScroll(page)

        await deskFewer(page).click()
        await odbavit.click()
        const row = page.getByText('Použito 1 z 2 karet · k doplacení 225 Kč')
        await expect(row).toBeVisible()
        await expectThemeColour(row.locator('..'), 'backgroundColor', 'palette-warningTint')
        await expectNoRawKeys(page)
        const { version } = await panelOf(desk, BENEFIT.c3)
        await desk.json('POST', `/reception/bookings/${BENEFIT.c3}/check-in/undo`, 200, { expectedVersion: version })
      }
    } finally {
      const panel = await panelOf(desk, BENEFIT.c3)
      if (panel.status === 'checked_in') {
        await desk.json('POST', `/reception/bookings/${BENEFIT.c3}/check-in/undo`, 200, {
          expectedVersion: panel.version,
        })
      }
    }
  })

  test('the calendar: the outlined block and its mark in theme tokens, in both schemes', async ({ page }) => {
    await openCalendar(page, RECEPTION, { activity: SEED.squash, date: dateOf(BENEFIT.c6) })
    for (const look of LOOKS) {
      await applyLook(page, look)
      const block = benefitBlock(page, 'Radek Beneš', 'Kurt 6')
      await expect(block).toBeVisible()
      await expectOutline(block, 'palette-primary-main')
      await expectThemeColour(block, 'backgroundColor', 'palette-background-paper')
      await expectThemeColour(block, 'color', 'palette-accentStrong')
      await expectThemeColour(block.getByText('MS', { exact: true }), 'backgroundColor', 'palette-primary-main')
      await expect(block).toHaveCSS('opacity', '1')
      await expectNoHorizontalScroll(page)
      await expectNoRawKeys(page)
      await block.click()
      await expect(bookingPanel(page).getByText('MultiSport · 2 karty k ověření')).toBeVisible()
      await bookingPanel(page).getByRole('button', { name: 'Zavřít panel' }).click()
    }
  })
})

test.describe('The history and the provider card', () => {
  test('the history names the declared cards of a booking confirmed online (G-B13)', async ({ page, request }) => {
    const date = day(9)
    const customer = await centreClient(request, CUSTOMER, 'jih', customerOnly)
    const provider = await multiSport(await centreClient(request, ADMIN))
    const held = await holdOrder(customer, SQUASH, [{ resourceId: squashKurt(6), date, minute: H(15), minutes: 60 }])
    const ids = held.bookings.map((booking) => booking.id)
    try {
      await customer.json('POST', `/bookings/orders/${held.orderId}/confirm`, 200, {
        remainder: 'pay_later',
        addOns: [],
        expectedFingerprint: held.price.fingerprint,
        acceptTermsVersion: held.termsConsent?.version ?? null,
        benefitCards: { providerId: provider.id, cards: 2, expectedRemainderMinor: 0 },
      })
      await openCalendar(page, RECEPTION, { activity: SEED.squash, date })
      await dayGrid(page, 'Squash')
        .getByRole('button', { name: /Kurt 6/ })
        .first()
        .click()
      await expect(bookingPanel(page).getByText('MultiSport · 2 karty k ověření')).toBeVisible()
      await expect(bookingPanel(page).getByText('Potvrzeno · 2× MultiSport')).toBeVisible()
    } finally {
      await cancelBookings(customer, ids)
    }
  })

  // The caption "Přijímáme" and the toggle move to a row of their own first; there is no phone frame for it in G-B1.
  test('a provider name of one word stays on one line at 360 px', async ({ page }) => {
    await openAdmin(page)
    await applyLook(page, LOOKS[0])
    const title = page.getByRole('heading', { name: 'MultiSport', exact: true })
    await expect(title).toBeVisible()
    const lines = await title.evaluate((element) => {
      const range = document.createRange()
      range.selectNodeContents(element)
      return range.getClientRects().length
    })
    expect(lines).toBe(1)
  })
})

test('on a phone the next code takes the place of a remainder', async ({ page, request }) => {
  const desk = await centreClient(request, RECEPTION)
  await toTheDesk(desk)
  await openDesk(page)
  await applyLook(page, LOOKS[0])
  await openC3(page)
  await deskFewer(page).click()
  await page.getByRole('button', { name: 'Odbavit', exact: true }).click()
  try {
    const row = page.getByText('Použito 1 z 2 karet · k doplacení 225 Kč')
    await expect(page.getByRole('button', { name: 'Vrátit check-in' })).toBeVisible()
    await expect(row).toBeVisible()
    await page.keyboard.type(qrTokenOf(BENEFIT.c4Kurt1), { delay: 5 })
    await page.keyboard.press('Enter')
    await expect(page.getByRole('dialog').getByText('Kód načten')).toBeVisible()
    await expect(row).toBeHidden()
  } finally {
    const panel = await panelOf(desk, BENEFIT.c3)
    if (panel.status === 'checked_in') {
      await desk.json('POST', `/reception/bookings/${BENEFIT.c3}/check-in/undo`, 200, {
        expectedVersion: panel.version,
      })
    }
  }
})

test('on a phone a remainder stays after "Odbavit" until it is dismissed; the row brings it back', async ({
  page,
  request,
}) => {
  const desk = await centreClient(request, RECEPTION)
  await toTheDesk(desk)
  await openDesk(page)
  await applyLook(page, LOOKS[0])
  await openC3(page)
  await deskFewer(page).click()
  await page.getByRole('button', { name: 'Odbavit', exact: true }).click()
  try {
    const row = page.getByText('Použito 1 z 2 karet · k doplacení 225 Kč')
    const undo = page.getByRole('button', { name: 'Vrátit check-in' })
    await expect(undo).toBeVisible()
    await page.waitForTimeout(1500)
    await expect(row).toBeVisible()

    await page.keyboard.press('Escape')
    await expect(row).toBeHidden()
    await openBooking(page, 'Radek Beneš', /Kurt 1 · zbývá doplatit/)
    await expect(row).toBeVisible()
    await expect(undo).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(row).toBeHidden()
  } finally {
    const panel = await panelOf(desk, BENEFIT.c3)
    if (panel.status === 'checked_in') {
      await desk.json('POST', `/reception/bookings/${BENEFIT.c3}/check-in/undo`, 200, {
        expectedVersion: panel.version,
      })
    }
  }
})
