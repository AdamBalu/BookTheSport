import { type APIRequestContext, expect, type Locator, type Page } from '@playwright/test'

import { blocksParam, bookUrl, signInCustomerAt, SQUASH } from './booking.ts'
import { addDays, type CentreClient, centreClient, centreToday, SEED } from './catalogue.ts'
import { psql } from './db.ts'

// Benefit cards (docs/superpowers/specs/2026-10-31-benefit-cards-design.md) on the real stack. Seed: api `npm run seed`
// between 8:00 and 20:00 (design §9; ids from api/prisma/seed/people.ids.ts BENEFIT_IDS). A spec restores what it
// changes: coverage and the toggle through the api, a desk check-in with its undo. A no-show has no way back, so it runs
// on a QE walk-in whose pending cards `declareCards` writes, never on the seeded Radek Beneš.

export const ADMIN = 'test-centre-admin'
export const RECEPTION = 'test-reception'
export const CUSTOMER = 'test-customer'
export const WATCH = 'test-customer-watch'
export const customerOnly = { staff: false }

export const BENEFIT = {
  company: 'be000000-0000-4000-8000-000000000001',
  c3: 'bec30000-0000-4000-8000-000000000003',
  c4Kurt1: 'bec30000-0000-4000-8000-000000000004',
  c4Kurt2: 'bec30000-0000-4000-8000-000000000005',
  c5: 'bec30000-0000-4000-8000-000000000006',
  c6: 'bec30000-0000-4000-8000-000000000007',
} as const

export type Provider = {
  id: string
  name: string
  mark: string
  enabled: boolean
  coverage: { activityId: string; minutesPerCard: number }[]
}
export type Providers = { providers: Provider[]; activities: { id: string; name: string }[]; checkInOff: boolean }

export const providersOf = (admin: CentreClient) => admin.json<Providers>('GET', '/benefit-providers', 200)

export const multiSport = async (admin: CentreClient) => {
  const found = (await providersOf(admin)).providers.find((provider) => provider.name === 'MultiSport')
  if (!found) throw new Error('jih has no MultiSport: run the seed')
  return found
}

export const setCoverage = (admin: CentreClient, providerId: string, activityId: string, minutes: number | null) =>
  admin.json<Provider>('PUT', `/benefit-providers/${providerId}/coverage/${activityId}`, 200, {
    minutesPerCard: minutes,
  })

export const setEnabled = (admin: CentreClient, providerId: string, enabled: boolean) =>
  admin.json<Provider>('PATCH', `/benefit-providers/${providerId}`, 200, { enabled })

// The month before the current one, in the centre's calendar: "2026-09".
export const lastMonth = () => addDays(`${centreToday().slice(0, 7)}-01`, -1).slice(0, 7)

export type UseRow = {
  cardsDeclared: number
  minutesPerCard: number
  cardsUsed: number | null
  coveredMinor: number | null
}
export const useOf = (bookingId: string): UseRow | null => {
  const row = psql(
    `SELECT cards_declared, minutes_per_card, cards_used, covered_minor FROM benefit_card_use WHERE booking_id = '${bookingId}'`,
  )
  if (row === '') return null
  const [cardsDeclared, minutesPerCard, cardsUsed, coveredMinor] = row.split('|')
  return {
    cardsDeclared: Number(cardsDeclared),
    minutesPerCard: Number(minutesPerCard),
    cardsUsed: cardsUsed ? Number(cardsUsed) : null,
    coveredMinor: coveredMinor ? Number(coveredMinor) : null,
  }
}

// Pending cards on a desk booking, as a confirmation at checkout leaves them: the desk's dialog cannot declare cards
// (design §1), and a fee has to land on a QE walk-in, not on a seeded customer.
export const declareCards = (bookingId: string, providerId: string, cards: number, minutesPerCard: number) => {
  psql(
    `INSERT INTO benefit_card_use (centre_id, booking_id, provider_id, cards_declared, minutes_per_card, updated_at)
     SELECT centre_id, id, '${providerId}', ${String(cards)}, ${String(minutesPerCard)}, now() FROM booking WHERE id = '${bookingId}'`,
  )
}

export const qrTokenOf = (bookingId: string) => psql(`SELECT qr_token FROM booking WHERE id = '${bookingId}'`)

// A hold's checkout for `user`, reached through the picker's URL with the given per-court blocks.
// These cases are about the cards: a seeded balance would pay what they leave (G-KC3), so its tile goes off.
export const creditTileOff = async (page: Page) => {
  await page.getByText(/^Kurty? držíme ještě/).waitFor()
  const credit = page.getByRole('checkbox', { name: /^Kredit/ })
  if ((await credit.count()) > 0 && (await credit.isChecked())) await credit.uncheck({ force: true })
}

export const openCheckout = async (
  page: Page,
  user: string,
  date: string,
  blocks: readonly [string, number, number][],
) => {
  await signInCustomerAt(page, user, bookUrl(SQUASH, date, 'calendar', blocksParam(blocks)))
  await page.getByRole('button', { name: 'Pokračovat' }).click()
  await page.waitForURL(/\/book\/checkout\/[0-9a-f-]{36}$/)
  await creditTileOff(page)
  return page.url().split('/').pop() ?? ''
}

export const releaseHold = async (request: APIRequestContext, user: string, orderId: string) => {
  const customer = await centreClient(request, user, 'jih', customerOnly)
  await customer.send('DELETE', `/bookings/orders/${orderId}/hold`)
}

// Runs `flow` as the centre admin, and puts the seeded terms of Squash and the toggle back afterwards.
export const restoringSquash = async (
  request: APIRequestContext,
  flow: (admin: CentreClient, provider: Provider) => Promise<void>,
) => {
  const admin = await centreClient(request, ADMIN)
  const provider = await multiSport(admin)
  try {
    await flow(admin, provider)
  } finally {
    await setCoverage(admin, provider.id, SEED.squash, 30)
    await setEnabled(admin, provider.id, true)
  }
}

export const savedStatus = (scope: Locator) => scope.getByRole('status').filter({ hasText: 'Uloženo' })

export const expectNoRawKeys = async (page: Page) => {
  await expect(page.locator('body')).not.toContainText(/\b(checkIn|checkout|benefitCards|receptionBooking)\.[a-zA-Z]+/)
}
