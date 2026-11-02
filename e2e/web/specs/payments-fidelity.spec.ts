import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

import { expect, type Locator, type Page, test } from '@playwright/test'

import { bookUrl, day, H, signInCustomerAt, SQUASH } from '../support/booking.ts'
import { centreClient } from '../support/catalogue.ts'
import { reseed } from '../support/customers.ts'
import { pageSettled } from '../support/page.ts'
import {
  cancelOnGateway,
  CARD_TILE,
  openCheckout,
  payAtDesk,
  paymentsWork,
  startCardPayment,
} from '../support/payments.ts'
import { bookingPanel, deskBook, openCalendar, quietWeekday, REFUND_RECEPTION, squash } from '../support/reception.ts'
import { centreUrl, signInStaff } from '../support/stack.ts'

// The checks of CLAUDE.md "FE visual fidelity" a browser can state on every Payments screen (G-P1–G-P7, G-P10) at the
// four widths and both themes: no page-wide overflow (2), tokens resolved to `--mui-*` (4), no raw key (7), 44 px (8).
// Composition and spacing are judged by a person against the drawings: `E2E_SHOTS=<dir>` keeps a screenshot of each.

const WIDTHS = [375, 768, 1024, 1440] as const
const THEMES = ['light', 'dark'] as const
const SHOTS = process.env.E2E_SHOTS
const MIN_TARGET = 44
const REFUND_STAFF = REFUND_RECEPTION

const measure = (page: Page) =>
  page.evaluate((min) => {
    const visible = (el: Element) => {
      const box = el.getBoundingClientRect()
      const css = getComputedStyle(el)
      return box.width > 0 && box.height > 0 && css.visibility !== 'hidden' && css.display !== 'none'
    }
    const root = document.querySelector('[role="dialog"], [role="complementary"]') ?? document.body
    const selector =
      'button, a[href], input:not([type="hidden"]), select, textarea, [role="radio"], [role="tab"], [role="combobox"], [role="switch"]'
    const small: { what: string; height: number; width: number }[] = []
    for (const el of root.querySelectorAll(selector)) {
      if (
        !visible(el) ||
        el.getAttribute('aria-hidden') === 'true' ||
        (el.getAttribute('aria-label') ?? '').startsWith('Volno ')
      )
        continue
      // A name stretched over its table row: the row is the target.
      const row = el.closest('tr')
      // The tiles' real input is invisible over its label: the label is the target.
      const target =
        row ??
        (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' ? (el.closest('label, .MuiInputBase-root') ?? el) : el)
      const box = target.getBoundingClientRect()
      if (Math.round(box.height) < min)
        small.push({
          what: `${target.tagName.toLowerCase()} ${target.className.slice(0, 50)} "${(target.getAttribute('aria-label') ?? target.textContent).trim().slice(0, 40)}"`,
          height: Math.round(box.height),
          width: Math.round(box.width),
        })
    }
    const text = document.body.innerText
    const rawKey =
      /\b(account|checkout|company|createRefund|dailyPayments|paymentReturn|refundFields|refunds|takePayment|errors)\.[a-zA-Z_.]+\b/.exec(
        text,
      )
    return {
      overflow: document.documentElement.scrollWidth - window.innerWidth,
      small,
      rawKey: rawKey?.[0] ?? null,
      tokens: getComputedStyle(document.documentElement).getPropertyValue('--mui-palette-primary-main') !== '',
    }
  }, MIN_TARGET)

// The browser mixes the button's elevation layer in with a rounding of a step or two per channel.
const MAX_ROUNDING = 2
const channelGap = (a: string, b: string) => {
  const channels = (css: string) => (css.match(/[0-9]+/g) ?? []).map(Number)
  const other = channels(b)
  return Math.max(...channels(a).map((value, index) => Math.abs(value - (other[index] ?? 0))))
}

const audit = async (page: Page, screen: string, primary?: Locator, reopen?: () => Promise<void>) => {
  const problems = new Set<string>()
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 900 })
    await page.waitForTimeout(150)
    // The calendar's panel moves into a sheet below its breakpoint, and a dialog opened from it closes with the move.
    if (reopen) await reopen()
    for (const theme of THEMES) {
      await page.emulateMedia({ colorScheme: theme })
      await page.waitForTimeout(150)
      const seen = await measure(page)
      expect
        .soft(seen.overflow, `${screen} ${String(width)} ${theme}: the page does not scroll sideways`)
        .toBeLessThanOrEqual(0)
      expect.soft(seen.rawKey, `${screen} ${String(width)} ${theme}: a raw key`).toBeNull()
      expect(seen.tokens, 'the theme runs on CSS variables').toBe(true)
      for (const one of seen.small) problems.add(`${String(width)} ${one.what} ${String(one.height)}`)
      if (SHOTS) {
        mkdirSync(SHOTS, { recursive: true })
        await page.screenshot({ path: join(SHOTS, `${screen}-${String(width)}-${theme}.png`), fullPage: true })
      }
      if (primary) {
        // The theme just changed, and a button's fill fades for 300 ms.
        await pageSettled(page)
        const colours = await primary.evaluate((el) => {
          const probe = document.createElement('i')
          probe.style.color = 'var(--mui-palette-primary-main)'
          el.append(probe)
          const token = getComputedStyle(probe).color
          probe.remove()
          return { token, background: getComputedStyle(el).backgroundColor }
        })
        expect
          .soft(channelGap(colours.background, colours.token), `${screen} ${theme}: the main action on its token`)
          .toBeLessThanOrEqual(MAX_ROUNDING)
      }
    }
  }
  await page.emulateMedia({ colorScheme: 'light' })
  await page.setViewportSize({ width: 1280, height: 720 })
  expect.soft([...problems], `${screen}: targets below ${String(MIN_TARGET)} px`).toEqual([])
}

test.setTimeout(240_000)
test.afterAll(() => {
  reseed()
})

test('G-P1 checkout, G-P2 return states', async ({ page }) => {
  await signInCustomerAt(page, 'test-customer', centreUrl('jih', '/bookings'))
  await openCheckout(page, 2, day(12), H(9))
  await page.getByRole('radio', { name: CARD_TILE }).check({ force: true })
  await audit(page, 'gp1-checkout', page.getByRole('button', { name: /^Zaplatit/ }))
  const transId = await startCardPayment(page)
  expect(transId).not.toBe('')
  await cancelOnGateway(page)
  await expect(page.getByRole('heading', { name: 'Platba je zrušená' })).toBeVisible({ timeout: 30_000 })
  await audit(page, 'gp2-cancelled')
  await page.getByRole('link', { name: 'Zpět k platbě' }).click()
  await page.getByRole('button', { name: /^Zaplatit/ }).click()
  await page.waitForURL(/\/pay\//)
  await page.goBack()
  await expect(page.getByText('Platba už probíhá')).toBeVisible()
  await audit(page, 'gp1-resume')
  await page.getByRole('button', { name: 'Pokračovat v platbě' }).click()
  await page.waitForURL(/\/pay\//)
  await page.getByRole('button', { name: 'Zaplatit' }).click()
  await page.waitForURL(/\/payment\/return\//)
  await expect(page.getByRole('heading', { name: 'Zaplaceno' })).toBeVisible({ timeout: 30_000 })
  await audit(page, 'gp2-paid')
})

test('G-P6 Moje platby, the invoice dialog, the debt notice', async ({ page }) => {
  await signInCustomerAt(page, 'test-customer-watch', centreUrl('jih', '/profile/payments'))
  await expect(page.getByRole('heading', { name: 'Moje platby' })).toBeVisible()
  await audit(page, 'gp6-payments')
  await page.getByRole('button', { name: 'Vystavit fakturu' }).first().click()
  await expect(page.getByRole('dialog', { name: 'Vystavit fakturu' })).toBeVisible()
  await audit(page, 'gp6-invoice')
})

test('G-P6 the debt notice', async ({ page }) => {
  await signInCustomerAt(page, 'test-customer-trusted', bookUrl(SQUASH, day(12), 'calendar'))
  const notice = page.getByRole('status').filter({ hasText: 'Dlužíte' }).first()
  await expect(notice).toBeVisible()
  await audit(page, 'gp6-debt')
})

test('G-P3 taking money and the refund sections', async ({ page, request }) => {
  const reception = await centreClient(request, REFUND_STAFF)
  const quiet = await quietWeekday(reception, 28)
  const unpaid = await deskBook(reception, { day: quiet, minute: H(9), courts: [squash(1)] })
  const paid = await deskBook(reception, { day: quiet, minute: H(18), courts: [squash(1)] })
  await payAtDesk(reception, paid.id)
  await openCalendar(page, REFUND_STAFF, { activity: SQUASH, date: quiet.date, booking: unpaid.id })
  await bookingPanel(page)
    .getByRole('button', { name: /^Přijmout/ })
    .click()
  const take = page.getByRole('dialog', { name: 'Přijmout platbu' })
  await audit(page, 'gp3-take', undefined, async () => {
    if (!(await take.isVisible()))
      await bookingPanel(page)
        .getByRole('button', { name: /^Přijmout/ })
        .click()
    await expect(take).toBeVisible()
  })

  await page.goto(centreUrl('jih', `/calendar?activity=${SQUASH}&date=${quiet.date}&booking=${paid.id}`))
  const cancel = page.getByRole('dialog', { name: 'Zrušit rezervaci' })
  await audit(page, 'gp3-cancel-refund', undefined, async () => {
    if (!(await cancel.isVisible()))
      await bookingPanel(page)
        .getByRole('button', { name: /^Zrušit rezervaci/ })
        .click()
    await expect(cancel).toBeVisible()
  })
})

test('G-P4 "Vrácení", G-P5 "Platby dne", "Nezaplaceno", the drawer and the refund dialog', async ({
  page,
  request,
}) => {
  const reception = await centreClient(request, REFUND_STAFF)
  const quiet = await quietWeekday(reception, 28)
  const booking = await deskBook(reception, { day: quiet, minute: H(10), courts: [squash(2)] })
  await payAtDesk(reception, booking.id)
  paymentsWork()
  await page.goto(centreUrl('jih', '/reception/refunds'))
  await signInStaff(page, REFUND_STAFF)
  await expect(page.getByRole('heading', { name: 'Vrácení' })).toBeVisible()
  await audit(page, 'gp4-refunds')

  await page.goto(centreUrl('jih', '/reception/payments'))
  await expect(page.getByRole('heading', { name: 'Platby dne' })).toBeVisible()
  await audit(page, 'gp5-day')
  const last = booking.customer.name.split(' ').at(-1) ?? ''
  await page.getByRole('row').filter({ hasText: last }).first().getByRole('button').first().click()
  await expect(page.getByText('Položky')).toBeVisible()
  await audit(page, 'gp5-drawer')
  await page.getByRole('button', { name: 'Vrátit', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'Vrátit platbu' })).toBeVisible()
  await audit(page, 'gp4-create-refund')

  await page.goto(centreUrl('jih', '/reception/payments?tab=open'))
  await expect(page.getByRole('button', { name: 'Přijmout' }).first()).toBeVisible()
  await audit(page, 'gp5-open')
})

test('G-P7 "Firma a platby", G-P5 the write-off', async ({ page }) => {
  await page.goto(centreUrl('jih', '/admin/company'))
  await signInStaff(page, 'test-centre-admin')
  await expect(page.getByRole('heading', { name: 'Firma a platby' })).toBeVisible()
  await audit(page, 'gp7-company')
  await page.getByRole('button', { name: 'Změnit klíče' }).click()
  await expect(page.getByRole('dialog', { name: 'Změnit klíče Comgate' })).toBeVisible()
  await audit(page, 'gp7-credentials')

  await page.goto(centreUrl('jih', '/reception/payments?tab=open'))
  await page.getByRole('button', { name: 'Odepsat' }).first().click()
  await expect(page.getByRole('dialog', { name: 'Odepsat dluh' })).toBeVisible()
  await audit(page, 'gp5-writeoff')
})

test('G-P10 the activity\'s "Platba online" and the add-on VAT select', async ({ page }) => {
  await page.goto(centreUrl('jih', '/admin/resources'))
  await signInStaff(page, 'test-centre-admin')
  await expect(page.getByText('Platba online').first()).toBeVisible()
  await audit(page, 'gp10-activity')
})
