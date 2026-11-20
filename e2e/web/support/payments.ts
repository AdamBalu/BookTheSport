import { execFileSync, spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { request as httpRequest } from 'node:http'
import { parseEnv } from 'node:util'

import { expect, type Page } from '@playwright/test'

import { H, SQUASH, squashKurt } from './booking.ts'
import { type CentreClient, centreInstant } from './catalogue.ts'
import { psql } from './db.ts'
import { centreUrl } from './stack.ts'

// Payments (docs/superpowers/specs/2026-10-31-payments-design.md) on the real stack. Every stack has its own Comgate
// simulator (api/test/mocks/fake-comgate), which its api calls and which pushes to its api: E2E_FAKE_COMGATE_URL.
// Seed: jih takes payments on `fake-merchant-1` in test mode, sever has no gateway. Specs reseed in `afterAll`.

export const stackEnv = () => parseEnv(readFileSync(process.env.E2E_API_ENV_FILE ?? '', 'utf8'))

const fakeUrl = () => {
  const url = process.env.E2E_FAKE_COMGATE_URL
  if (!url) throw new Error('E2E_FAKE_COMGATE_URL is unset: source a stack of scripts/test-stack.mjs.')
  return url
}

// `connection: close`: an idle socket the simulator already closed would answer a reused connection with ECONNRESET.
const NEW_CONNECTION = { connection: 'close' }

// One of the simulator's scenarios: `next-push?drop=true`, `notify/<transId>?times=2`, `next-refund?mode=1402`, …
export const fakeControl = async (path: string) => {
  const response = await fetch(`${fakeUrl()}/__control/${path}`, { method: 'POST', headers: NEW_CONNECTION })
  expect(response.status, `fake ${path}`).toBe(200)
}

type FakePaymentView = {
  transId: string
  merchant: string
  price: number
  status: string
  refId: string
  test: boolean
  pushes: { status: string; httpStatus: number | null; attempt: number }[]
  refunds: unknown[]
}

export const fakePayment = async (transId: string) => {
  const response = await fetch(`${fakeUrl()}/__control/payments/${transId}`, { headers: NEW_CONNECTION })
  return (await response.json()) as FakePaymentView
}

const WORK_RUNS = 6

// The batch the schedule runs every minute: reconcile, send refunds, render documents. A run renders the 100 oldest
// documents, and a fresh seed leaves more than that waiting, so this runs until none is left, as the schedule would.
export const paymentsWork = () => {
  for (let run = 0; run < WORK_RUNS; run += 1) {
    execFileSync('node', ['dist/cron/payments-work.js'], {
      cwd: process.env.E2E_API_DIR,
      env: { ...process.env, ...stackEnv() },
      encoding: 'utf8',
      stdio: 'pipe',
    })
    if (psql('SELECT count(*) FROM billing_document WHERE rendered_at IS NULL') === '0') return
  }
  throw new Error('Documents are still waiting after the batch ran six times.')
}

const API_PORT_BASE = 8300
const LIVE_API_PORT_BASE = 9000
const LIVE_API_ROOT = 'http://127.0.0.1'
const LIVE_API_READY_ATTEMPTS = 120
const LIVE_API_READY_WAIT_MS = 500
// Not `**/api/**`: Vite serves the generated client from /src/api/.
const ON_API = (url: URL) => url.pathname.startsWith('/api/')

const apiPort = () => {
  const n = Number((process.env.E2E_WEB_ADDRESS ?? '').split('.').at(-1))
  if (!Number.isInteger(n) || n === 0) throw new Error('E2E_WEB_ADDRESS is unset: source a stack.')
  return API_PORT_BASE + n
}

// A second api on the stack's database with PAYMENTS_LIVE_ALLOWED on, because a stack keeps it off like every
// environment before the security review (XC-23). The page's api calls go to it, under the centre's host name.
export const withLiveAllowedApi = async (page: Page, slug: string, flow: () => Promise<void>) => {
  const port = LIVE_API_PORT_BASE + apiPort() - API_PORT_BASE
  const server = spawn('node', ['dist/main.js'], {
    cwd: process.env.E2E_API_DIR,
    env: { ...process.env, ...stackEnv(), PORT: String(port), HOST: '127.0.0.1', PAYMENTS_LIVE_ALLOWED: 'true' },
    stdio: 'ignore',
  })
  try {
    for (let attempt = 0; ; attempt += 1) {
      const up = await fetch(`${LIVE_API_ROOT}:${String(port)}/health`, { headers: NEW_CONNECTION }).catch(() => null)
      if (up?.ok) break
      if (attempt === LIVE_API_READY_ATTEMPTS) throw new Error('The live-allowed api did not start.')
      await new Promise((resolve) => setTimeout(resolve, LIVE_API_READY_WAIT_MS))
    }
    await page.route(ON_API, async (route) => {
      const { pathname, search } = new URL(route.request().url())
      const url = `${LIVE_API_ROOT}:${String(port)}${pathname.replace('/api', '')}${search}`
      const headers = { ...route.request().headers(), host: `${slug}.localhost` }
      await route.fulfill({ response: await route.fetch({ url, headers }) })
    })
    await flow()
  } finally {
    await page.unrouteAll({ behavior: 'ignoreErrors' })
    server.kill()
  }
}

// Comgate's push as a stranger sends it, from the given source address. The api reads the address of the connection,
// so a loopback address outside COMGATE_NOTIFY_IPS is a real foreign source. Answers the status.
export const pushFrom = (
  localAddress: string,
  body: Record<string, string>,
  headers: Record<string, string> = {},
  host = 'jih.localhost',
) =>
  new Promise<number>((resolve, reject) => {
    const payload = JSON.stringify(body)
    const req = httpRequest(
      {
        host: '127.0.0.1',
        localAddress,
        port: apiPort(),
        path: '/payments/comgate/notify',
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'content-length': Buffer.byteLength(payload),
          host,
          ...headers,
        },
      },
      (response) => {
        response.resume()
        response.on('end', () => {
          resolve(response.statusCode ?? 0)
        })
      },
    )
    req.on('error', reject)
    req.end(payload)
  })

export const transIdOf = (page: Page) => new URL(page.url()).pathname.split('/').at(-1) ?? ''

export const paymentOfTrans = (transId: string) =>
  psql(`SELECT id FROM payment WHERE provider_transaction_id = '${transId}'`)

export const paymentState = (paymentId: string) => psql(`SELECT status FROM payment WHERE id = '${paymentId}'`)

// How many postings carry a payment's money: a double delivery must not add a second.
export const paymentPostings = (paymentId: string) =>
  Number(
    psql(
      `SELECT count(DISTINCT e.transaction_id) FROM ledger_entry e JOIN ledger_transaction t ON t.id = e.transaction_id
       WHERE t.kind = 'payment' AND e.booking_id IN (
         SELECT booking_id FROM ledger_entry WHERE transaction_id = (SELECT ledger_transaction_id FROM payment WHERE id = '${paymentId}'))`,
    ),
  )

// Opens checkout for one Squash court through the picker's own URL, which holds it.
export const openCheckout = async (page: Page, kurt: number, date: string, minute = H(18), slug = 'jih') => {
  const selection = new URLSearchParams({
    activity: SQUASH,
    resources: squashKurt(kurt),
    start: centreInstant(date, minute),
    minutes: '60',
  })
  await page.goto(centreUrl(slug, `/book/checkout?${selection.toString()}`))
  await page.waitForURL(/\/book\/checkout\/[0-9a-f-]{36}$/, { timeout: 20_000 })
  await expect(page.getByRole('heading', { name: 'Shrnutí a platba' })).toBeVisible()
  await page.getByRole('radio').first().waitFor()
  // A customer's credit is on by default and would pay it all: these flows are about the card.
  const credit = page.getByRole('checkbox', { name: /^Kredit/ })
  if ((await credit.count()) > 0) await credit.uncheck({ force: true })
  return new URL(page.url()).pathname.split('/').at(-1) ?? ''
}

export const CARD_TILE = /Karta nebo převod/

export const payButton = (page: Page) => page.getByRole('button', { name: /^Zaplatit/ })

// Chooses the card tile and goes to the gateway's page; answers its transaction id.
export const startCardPayment = async (page: Page) => {
  await page.getByRole('radio', { name: CARD_TILE }).check({ force: true })
  await expect(payButton(page)).toBeEnabled({ timeout: 20_000 })
  await payButton(page).click()
  await page.waitForURL(/\/pay\//)
  return transIdOf(page)
}

export const payOnGateway = async (page: Page) => {
  await page.getByRole('button', { name: 'Simulovat zaplacení' }).click()
  await page.waitForURL(/\/payment\/return\//)
}

export const cancelOnGateway = async (page: Page) => {
  await page.getByRole('button', { name: 'Zrušit' }).click()
  await page.waitForURL(/\/payment\/return\//)
}

// A whole online payment of one held court, on the fake page: answers the ids it made.
export const payCourtOnline = async (page: Page, kurt: number, date: string, minute = H(18)) => {
  const orderId = await openCheckout(page, kurt, date, minute)
  const transId = await startCardPayment(page)
  await payOnGateway(page)
  await expect(page.getByRole('heading', { name: 'Zaplaceno' })).toBeVisible({ timeout: 30_000 })
  const paymentId = paymentOfTrans(transId)
  const bookingId = psql(`SELECT id FROM booking WHERE order_id = '${orderId}' LIMIT 1`)
  return { orderId, transId, paymentId, bookingId }
}

type DueItem = { duePartId: string; bookingId: string | null; outstandingMinor: number }

// Records money at the desk the way the dialog does: everything due on `bookingId`, one tender. Answers the payment.
export const payAtDesk = async (client: CentreClient, bookingId: string, tender: 'cash' | 'card_terminal' = 'cash') => {
  const due = await client.json<{ items: DueItem[] }>('GET', `/reception/payments/due?bookingId=${bookingId}`, 200)
  const items = due.items
    .filter((item) => item.bookingId === bookingId)
    .map(({ duePartId, bookingId: id, outstandingMinor }) => ({
      duePartId,
      bookingId: id,
      amountMinor: outstandingMinor,
    }))
  const amountMinor = items.reduce((sum, { amountMinor: part }) => sum + part, 0)
  await client.json('POST', '/reception/payments', 201, {
    clientRequestId: crypto.randomUUID(),
    items,
    tenders: [{ tender, amountMinor }],
  })
  const paymentId = psql(
    `SELECT p.id FROM payment p JOIN payment_part pp ON pp.payment_id = p.id
     WHERE pp.booking_id = '${bookingId}' ORDER BY p.created_at DESC LIMIT 1`,
  )
  return { paymentId, amountMinor }
}
