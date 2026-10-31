import { expect, type Locator, type Page, test } from '@playwright/test'

import { SEED } from '../support/catalogue.ts'
import { type FullMail, mailViewUrl, onlyMail } from '../support/mailpit.ts'
import {
  bookSomewhere,
  cancelMine,
  type Customer,
  deleteCustomers,
  kurt,
  needsThrowawayDatabase,
  newCustomer,
  sendMail,
  SQUASH,
} from '../support/notifications.ts'
import { expectNoHorizontalScroll, hexToRgb } from '../support/page.ts'
import { centreUrl, signInThroughKeycloak } from '../support/stack.ts'

// The e-mail as a mail client shows it (Mailpit's own HTML view, inline images resolved), against G-N3, G-N4 and G-N5
// (screen-email-confirmation, screen-email-notice) at phone width and at 600 px. Strict: the frames' sizes and the
// tokens of docs/design-language.md §7; the accent comes from the centre's look (TEN-5).

const WIDTHS = [390, 600] as const
const CANVAS = '#F7F9FB'
const TEXT = '#14202B'
const MUTED = '#5B6B7A'
const CARD_RADIUS = '16px'
const JIH_ACCENT = '#0F7C6E'
const JIH_ON_ACCENT = '#FFFFFF'
const SEVER_ACCENT = '#F5D547'
const SEVER_ON_ACCENT = '#201B08'
const CODE_PX = 180

test.beforeEach(needsThrowawayDatabase)
test.afterAll(({ request }) => deleteCustomers(request))

const openMail = async (page: Page, mail: FullMail, width: number) => {
  await page.setViewportSize({ width, height: 900 })
  await page.goto(mailViewUrl(mail.ID))
  await expect(page.locator('h1')).toBeVisible()
}

const expectImageLoaded = (image: Locator) =>
  expect.poll(() => image.evaluate((node: HTMLImageElement) => node.complete && node.naturalWidth > 0)).toBe(true)

const expectLayout = async (page: Page, width: number) => {
  await expectNoHorizontalScroll(page)
  await expect(page.locator('body')).toHaveCSS('background-color', hexToRgb(CANVAS))
  await expect(page.locator('body')).toHaveCSS('color', hexToRgb(TEXT))
  await expect(page.locator('body')).toHaveCSS('font-size', '16px')
  const heading = page.locator('h1')
  await expect(heading).toHaveCSS('font-size', '22px')
  await expect(heading).toHaveCSS('font-weight', '700')
  const box = await heading.boundingBox()
  expect(box?.width ?? 0, 'the card keeps inside the frame').toBeLessThanOrEqual(Math.min(width, 600) - 16)
}

const expectButton = async (page: Page, name: string, accent: string, onAccent: string) => {
  const link = page.getByRole('link', { name, exact: true })
  await expect(link).toBeVisible()
  await expect(link).toHaveCSS('color', hexToRgb(onAccent))
  await expect(link).toHaveCSS('font-weight', '700')
  await expect(link.locator('xpath=ancestor::td[1]')).toHaveCSS('background-color', hexToRgb(accent))
  await expect(link.locator('xpath=ancestor::td[1]')).toHaveCSS('border-radius', CARD_RADIUS)
  const box = await link.boundingBox()
  expect(box?.height ?? 0, 'G-N3: the button is 52 px high').toBeGreaterThanOrEqual(52)
}

// An order's confirmation, sent.
const confirmation = async (customer: Customer, request: Parameters<typeof onlyMail>[0], subject: string) => {
  await sendMail()
  return onlyMail(request, customer.email, subject)
}

test.describe('jih, one court (G-N3)', () => {
  for (const width of WIDTHS) {
    test(`at ${String(width)} px: logo, card, code, button, footer`, async ({ page, request }) => {
      const customer = await newCustomer(request)
      await bookSomewhere(customer)
      const mail = await confirmation(customer, request, 'Rezervace potvrzena: ')
      await openMail(page, mail, width)
      await expectLayout(page, width)

      const logo = page.getByRole('img', { name: 'Sportcentrum Jih' })
      await expectImageLoaded(logo)
      const code = page.getByRole('img', { name: 'QR kód rezervace' })
      await expectImageLoaded(code)
      expect((await code.boundingBox())?.width).toBe(CODE_PX)
      await expectButton(page, 'Moje rezervace', JIH_ACCENT, JIH_ON_ACCENT)
      await expect(page.getByText('Jižní 1234/5, 639 00 Brno')).toBeVisible()
      await expect(page.getByText('Kód rezervace', { exact: true })).toHaveCSS('font-size', '13px')
      await expect(page.getByText('Kód rezervace', { exact: true })).toHaveCSS('color', hexToRgb(MUTED))
    })
  }
})

test.describe('jih, two courts (G-N4)', () => {
  test('the codes stack on a phone and sit side by side at 600 px', async ({ page, request }) => {
    const customer = await newCustomer(request)
    await bookSomewhere(customer, { courts: [kurt(5), kurt(6)] })
    const mail = await confirmation(customer, request, 'Rezervace potvrzena: ')

    const positions = async (width: number) => {
      await openMail(page, mail, width)
      await expectLayout(page, width)
      const first = await page.getByRole('img', { name: 'QR kód rezervace · Kurt 5' }).boundingBox()
      const second = await page.getByRole('img', { name: 'QR kód rezervace · Kurt 6' }).boundingBox()
      return { first, second }
    }
    const phone = await positions(390)
    expect(phone.second?.y ?? 0, 'stacked').toBeGreaterThan(phone.first?.y ?? 0)
    const wide = await positions(600)
    expect(wide.second?.y, 'side by side').toBe(wide.first?.y)
  })
})

test.describe('sever (G-N4 sever)', () => {
  for (const width of WIDTHS) {
    test(`at ${String(width)} px: the yellow accent with dark text, the name as text, EUR, English`, async ({
      page,
      request,
    }) => {
      const customer = await newCustomer(request, { slug: 'sever', language: 'en' })
      await bookSomewhere(customer, { activityId: SEED.severTennis, courts: [SEED.severCourt1] })
      const mail = await confirmation(customer, request, 'Booking confirmed: ')
      await openMail(page, mail, width)
      await expectLayout(page, width)
      await expect(page.getByText('Sportcentrum Sever').first()).toBeVisible()
      await expectButton(page, 'My bookings', SEVER_ACCENT, SEVER_ON_ACCENT)
      expect(mail.Text).toContain('€')
      expect(mail.ReplyTo, 'sever has no contact e-mail').toEqual([])
      await expect(page.locator('html')).toHaveAttribute('lang', 'en')
    })
  }
})

test.describe('a notice (G-N5)', () => {
  for (const width of WIDTHS) {
    test(`cancelled at ${String(width)} px: no code, the button back to the picker`, async ({ page, request }) => {
      const customer = await newCustomer(request)
      const { bookingId, slot } = await bookSomewhere(customer)
      await cancelMine(customer, bookingId)
      const mail = await confirmation(customer, request, 'Rezervace zrušena: ')
      await openMail(page, mail, width)
      await expectLayout(page, width)
      await expect(page.getByRole('img', { name: /QR/ })).toHaveCount(0)
      await expectButton(page, 'Rezervovat znovu', JIH_ACCENT, JIH_ON_ACCENT)

      const href = await page.getByRole('link', { name: 'Rezervovat znovu' }).getAttribute('href')
      expect(new URL(href ?? '').host, 'a host from the centre row, never the custom domain in dev').toBe(
        new URL(centreUrl('jih', '/')).host,
      )
      expect(href).toContain(`/book/${SQUASH}?date=${slot.date}`)
    })
  }
})

test('the links work: "Moje rezervace" opens the booking through a real sign-in, "Rezervovat znovu" the day', async ({
  page,
  request,
}) => {
  const customer = await newCustomer(request)
  const { bookingId, slot } = await bookSomewhere(customer)
  const mail = await confirmation(customer, request, 'Rezervace potvrzena: ')
  await openMail(page, mail, 600)
  const href = (await page.getByRole('link', { name: 'Moje rezervace' }).getAttribute('href')) ?? ''
  expect(href).toBe(centreUrl('jih', `/bookings/${bookingId}`))
  await page.goto(href)
  await signInThroughKeycloak(page, customer.email, { password: customer.password })
  await page.waitForURL(centreUrl('jih', `/bookings/${bookingId}`))
  await expect(page.getByText(/Kurt 5/).first()).toBeVisible()

  await cancelMine(customer, bookingId)
  const cancelled = await confirmation(customer, request, 'Rezervace zrušena: ')
  await openMail(page, cancelled, 600)
  const again = (await page.getByRole('link', { name: 'Rezervovat znovu' }).getAttribute('href')) ?? ''
  await page.goto(again)
  await expect(page).toHaveURL(new RegExp(`date=${slot.date}`))
})
