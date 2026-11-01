import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

import { expect, type Locator, type Page, test } from '@playwright/test'

import { psqlOwner } from './db.ts'
import { centreUrl, signInStaff } from './stack.ts'

import type { CentreClient } from './catalogue.ts'

// Customer search and card (docs/superpowers/specs/2026-10-30-customers-design.md) on the real stack. Seed: api
// `npm run seed` (design §10.1, ids from api/prisma/seed/people.ids.ts); a rerun restores merged, blocked and lifted
// fixtures and the bookings of "today". The dev database is shared and keeps what earlier runs left (17 "Petra
// Telefonní" from accounts-sign-in): counts are read from the api, never hard coded.

const profileId = (n: number) => `c2000000-0000-4000-8000-000000000${String(n)}`

export const PEOPLE = {
  jana: profileId(101),
  severCustomer: profileId(102),
  petrNovak: profileId(201),
  eva: profileId(203),
  petrDvorak: profileId(107),
  severPetrDvorak: profileId(109),
  tomasCerny: profileId(108),
  jiriNovak: profileId(301),
  janNovak: profileId(303),
  pavelNovak: profileId(304),
  tomasCernyDesk: profileId(313),
} as const

export const RECEPTION = 'test-reception'
export const ADMIN = 'test-centre-admin'
export const BLOCKED_CUSTOMER = 'test-customer-blocked'
export const DUP_CUSTOMER = 'test-customer-dup'

const API_DIR = fileURLToPath(new URL('../../../api', import.meta.url))
const SEED_ATTEMPTS = 3

// Restores the customers fixtures with the seed's own idempotent run (another agent's run on the shared database may
// collide once). Called from hooks, which get the time for it.
export const reseed = () => {
  test.setTimeout(240_000)
  for (let attempt = 1; ; attempt += 1) {
    try {
      execFileSync('npm', ['run', 'seed'], { cwd: API_DIR, shell: true, stdio: 'pipe', timeout: 150_000 })
      return
    } catch (error) {
      if (attempt === SEED_ATTEMPTS) throw error
    }
  }
}

export const searchField = (page: Page) => page.getByRole('combobox', { name: 'Hledat zákazníka' })
export const resultPanel = (page: Page) => page.getByRole('listbox', { name: 'Výsledky hledání' })
export const hitRow = (panel: Locator, name: string) => panel.getByRole('option').filter({ hasText: name })

// The real sign-in on the card of `customerId`, waiting for the card itself.
// Eva's seeded court today is paid at the desk, so its charge falls due at its end and her debt grows from 150 Kč once
// the clock passes it. What these specs read is the debt of a court not yet ended, at any hour they run.
export const evaCourtStillAhead = () => {
  psqlOwner(`UPDATE sales_order_due_part part SET due_at = now() + interval '1 day' FROM booking
    WHERE booking.order_id = part.order_id AND booking.booker_profile_id = '${PEOPLE.eva}' AND booking.status = 'confirmed_unpaid'
      AND part.due_at <= now() + interval '1 day'`)
}

export const openCardSignedIn = async (page: Page, user: string, customerId: string) => {
  await page.goto(centreUrl('jih', `/customers/${customerId}`))
  await signInStaff(page, user)
  await expect(page.getByText('Poznámky personálu')).toBeVisible()
}

export const openCard = async (page: Page, customerId: string) => {
  await page.goto(centreUrl('jih', `/customers/${customerId}`))
  await expect(page.getByText('Poznámky personálu')).toBeVisible()
}

export type WalkIn = { id: string; firstName: string; lastName: string; customerNumber: string }
export type SearchResult = {
  total: number
  items: {
    id: string
    firstName: string
    lastName: string
    exact: boolean
    matchedBy: string
    owedMinor: number
    standing: string | null
  }[]
}

export const search = (client: CentreClient, q: string) =>
  client.json<SearchResult>('POST', '/customers/search', 200, { q })

// A phone no seeded or earlier QE profile has (the seed's volume block is +420790…).
export const qePhone = () => `+420799${String(Date.now() % 1_000_000).padStart(6, '0')}`

// A last name no earlier run used (names take letters only): QE walk-ins are found by it and swept with `sweepWalkIns`.
export const qeLastName = (base: string) =>
  `${base}${Date.now()
    .toString(26)
    .replace(/\d/g, (digit) => 'qrstuvwxyz'.charAt(Number(digit)))}`

export const qeWalkIn = (client: CentreClient, lastName: string, phone = qePhone()) =>
  client.json<WalkIn>('POST', '/customers/walk-in', 201, { firstName: 'QE', lastName, phone })

const SINK = { firstName: 'QE', lastName: 'Odložený' }

// The dev database's rows are never deleted: what a spec created at the desk is merged into one lasting "QE Odložený"
// profile, so it leaves the search, the list and the duplicates, and at most that one row stays behind.
export const sweepWalkIns = async (client: CentreClient, ids: readonly string[]) => {
  const found = await search(client, `${SINK.firstName} ${SINK.lastName}`)
  const sink =
    found.items.find((hit) => hit.lastName === SINK.lastName)?.id ?? (await qeWalkIn(client, SINK.lastName)).id
  for (const duplicateId of ids) {
    await client.json('POST', `/customers/${sink}/merge`, 200, { duplicateId })
  }
}
