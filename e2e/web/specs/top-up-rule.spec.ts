import { expect, type Page, test } from '@playwright/test'

import { blocksParam, cancelBookings, H } from '../support/booking.ts'
import { addDays, type CentreClient, centreClient, centreToday } from '../support/catalogue.ts'
import { usesToken } from '../support/css-token.ts'
import { centreUrl, signInThroughKeycloak } from '../support/stack.ts'

// Sprint's rule (centre booking rules plan §1): a customer who has not booked yet tops up before the first online
// booking. On the sales-demo centre sprint (`npm run seed:demo`), as test-customer, whose sprint profile has no booking
// that counts. The spec asks for 600 Kč above what that profile has topped up so far, so every run starts blocked, puts
// the demo's own rule back after, and cancels the booking it makes (a cancelled booking does not count as had).

const SPRINT = 'sprint'
const TENIS = 'de700002-0000-4000-8000-000000010001'
/** Kurt 6, an indoor hard court the demo week leaves free from five days on. */
const KURT_6 = 'de700002-0000-4000-8000-000000020006'
const CUSTOMER_PROFILE = 'de700002-0000-4000-8000-000000060000'
const DEMO_RULE = { mode: 'first_booking', amountMinor: 60_000 }
const TOP_UP_MINOR = 60_000

type TopUpRule = { mode: string; amountMinor: number; available: boolean }
type Rules = Record<string, unknown> & {
  payLater: { activityIds: string[]; groupIds: string[]; trustedProfileCount: number }
  cancellation: { policyId: string; refundTargets: string[]; refundTarget: string; tiers: unknown[]; noShow: unknown }
  courtLimit: { centre: number; groups: { groupId: string; limit: number }[] }
  checkIn: { mode: string; selfCheckIn: boolean }
  topUpRule: TopUpRule
}

const figure = (minor: number) => `${new Intl.NumberFormat('cs-CZ').format(minor / 100).replace(/\s/g, '\\s')}\\sKč`

/** The whole rules form as the api last answered it, with this top-up rule. */
const saveTopUpRule = async (admin: CentreClient, topUpRule: { mode: string; amountMinor: number }) => {
  const rules = await admin.json<Rules>('GET', '/booking/rules', 200)
  const { currency: _c, payLater, cancellation, checkIn, topUpRule: _t, ...rest } = rules
  const { policyId: _p, refundTargets: _r, ...cancellationBody } = cancellation
  const saved = await admin.json<Rules>('PUT', '/booking/rules', 200, {
    ...rest,
    payLater: { activityIds: payLater.activityIds, groupIds: payLater.groupIds },
    cancellation: cancellationBody,
    checkIn: { mode: checkIn.mode, selfCheckIn: checkIn.selfCheckIn },
    topUpRule,
  })
  expect(saved.topUpRule).toMatchObject(topUpRule)
}

/** The first weekday at least five days out: past the demo week, inside the horizon. */
const freeWeekday = () => {
  for (let days = 5; days < 12; days += 1) {
    const date = addDays(centreToday(), days)
    const weekday = new Date(`${date}T12:00:00Z`).getUTCDay()
    if (weekday !== 0 && weekday !== 6) return date
  }
  throw new Error('No weekday in the next week.')
}

/** Signs in on sprint's own host (a session is per host), then opens `url`. */
const signInAtSprint = async (page: Page, url: string) => {
  await page.goto(centreUrl(SPRINT, '/bookings'))
  await signInThroughKeycloak(page, 'test-customer')
  await page.waitForURL(/\/bookings$/)
  await page.goto(url)
}

const expectNoSideScroll = async (page: Page) => {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
}

test('a new customer at sprint is told what to top up, tops up by card and books from credit', async ({
  page,
  request,
}) => {
  test.setTimeout(180_000)
  test.skip(!process.env.E2E_FAKE_COMGATE_URL, 'needs the stack to run the Comgate simulator')
  const admin = await centreClient(request, 'test-centre-admin', SPRINT)
  const card = await admin.send('GET', `/customers/${CUSTOMER_PROFILE}/card`)
  test.skip(card.status() === 404, 'needs the sales demo: npm run seed:demo')
  await saveTopUpRule(admin, DEMO_RULE)
  const before = (
    await admin.json<{ topUpRule: { currentMinor: number | null } | null }>(
      'GET',
      `/customers/${CUSTOMER_PROFILE}/card`,
      200,
    )
  ).topUpRule
  if (before?.currentMinor === null || before === null)
    throw new Error('test-customer has had a booking at sprint, so the rule cannot ask them: rerun npm run seed:demo.')
  const required = before.currentMinor + TOP_UP_MINOR
  const customer = await centreClient(request, 'test-customer', SPRINT, { staff: false })
  const made: string[] = []
  try {
    await saveTopUpRule(admin, { mode: 'first_booking', amountMinor: required })
    const date = freeWeekday()
    const url = centreUrl(SPRINT, `/book/${TENIS}?date=${date}&mode=calendar${blocksParam([[KURT_6, H(10), 60]])}`)

    // Blocked: why and how much, at phone width in both schemes, with the way to the top-up.
    await page.setViewportSize({ width: 375, height: 812 })
    await signInAtSprint(page, url)
    const notice = page.getByRole('status').filter({ hasText: 'Před první rezervací online' })
    await expect(notice).toHaveText(
      new RegExp(
        `^Před první rezervací online je potřeba dobít kredit aspoň za ${figure(required)}\\. Chybí ${figure(TOP_UP_MINOR)}\\.Dobít kredit$`,
      ),
    )
    const topUp = notice.getByRole('link', { name: 'Dobít kredit' })
    expect((await topUp.boundingBox())?.height).toBeGreaterThanOrEqual(44)
    for (const scheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme: scheme })
      await expect
        .poll(() =>
          usesToken(page, '[role="status"] a[href="/credit"]', 'backgroundColor', '--mui-palette-primary-main'),
        )
        .toBe(true)
      await expectNoSideScroll(page)
    }
    const refused = await customer.send('POST', '/bookings', {
      activityId: TENIS,
      resourceIds: [KURT_6],
      startsAt: new Date(`${date}T09:00:00Z`).toISOString(),
      minutes: 60,
    })
    expect(refused.status()).toBe(409)
    expect(await refused.json()).toMatchObject({
      code: 'BOOKING_BLOCKED_TOP_UP',
      details: ['first_booking', String(required), String(TOP_UP_MINOR)],
    })

    // Top up 600 Kč on the gateway's page, and back to the very booking view.
    await topUp.click()
    await page.waitForURL(/\/credit$/)
    await page.getByLabel('Jiná částka').fill(String(TOP_UP_MINOR / 100))
    await page
      .getByRole('button', { name: /^Dobít/ })
      .last()
      .click()
    await page.getByRole('button', { name: 'Zaplatit', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Kredit je dobitý' })).toBeVisible()
    await page.getByRole('link', { name: 'Zpět k rezervaci' }).click()
    await page.waitForURL((current) => current.pathname === `/book/${TENIS}` && current.search.includes(KURT_6))
    await expect(page.getByText('Před první rezervací online')).toHaveCount(0)

    // Book it, paid from the credit just topped up.
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.getByRole('button', { name: 'Pokračovat' }).click()
    await page.waitForURL(/\/book\/checkout\//)
    const terms = page.getByRole('checkbox', { name: /obchodní podmínky/i })
    if ((await terms.count()) > 0) await terms.check({ force: true })
    await page.getByRole('button', { name: /^Zaplatit kreditem/ }).click()
    await page.waitForURL(/\/book\/confirmed\//)
    const orderId = page.url().split('/').pop() ?? ''
    const order = await customer.json<{ bookings: { id: string; status: string }[] }>(
      'GET',
      `/me/orders/${orderId}`,
      200,
    )
    made.push(...order.bookings.map((booking) => booking.id))
    expect(order.bookings.map((booking) => booking.status)).toEqual(['confirmed_paid'])
  } finally {
    await cancelBookings(customer, made)
    await saveTopUpRule(admin, DEMO_RULE)
  }
})
