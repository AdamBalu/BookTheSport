import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { createServer, IncomingMessage, request as httpRequest, Server, ServerResponse } from 'node:http'
import { AddressInfo } from 'node:net'

import { paymentPage, resultPage } from './page'
import { FakeComgateSnapshot, FakeComgateState, FakePayment, FakeRefundOutcome } from './state'

/**
 * `npm run fake:comgate`: the simulator as a real HTTP server on loopback, for real-runtime evidence and Playwright.
 * Never deployed: Joi keeps COMGATE_API_URL official in stage and production.
 *
 * - `/v2.0/…`: the documented REST subset (state.ts).
 * - `GET /pay/:transId`: a generic checkout page (page.ts), "Simulovat zaplacení" and "Zrušit platbu". It posts to
 *   `/pay/:transId/paid|cancelled`; a finished payment's page sends the payer back to the shop.
 * - `/__control/…`: the scenarios a real gateway can't be told to play. See `control`.
 *
 * It also serves the public demo's test payments, where it restarts with every deploy. Two env options, both off by
 * default: `FAKE_COMGATE_STATE_FILE=<path>` keeps the state in a JSON file, written on every change and read at start;
 * `FAKE_COMGATE_UNKNOWN_AS_CANCELLED=1` answers status and cancel of an unknown transaction as for a cancelled one.
 */

const DEFAULT_PORT = 8091
/** The api itself, no `/api`: that prefix is only Vite's proxy. The centre comes from the `Host` sent with the push. */
const DEFAULT_NOTIFY_URL = 'http://127.0.0.1:8080/payments/comgate/notify'
const LOOPBACK = '127.0.0.1'
const EXPIRY_SWEEP_MS = 5_000
/** Comgate retries up to 1000 times. Five, two seconds apart, shows the behaviour without flooding a dev api. */
const PUSH_ATTEMPTS = 5
const PUSH_RETRY_MS = 2_000
const MAX_BODY_BYTES = 64 * 1024

interface PushPlan {
  times: number
  delayMs: number
  drop: boolean
  form: boolean
}

interface PushAttempt {
  transId: string
  status: string
  attempt: number
  format: 'json' | 'form'
  /** Null when the api could not be reached. */
  httpStatus: number | null
}

export interface FakeComgateOptions {
  port: number
  notifyUrl: string
  /** Where the state survives a restart; none keeps it in memory only. */
  stateFile?: string | null
  unknownAsCancelled?: boolean
}

export interface RunningFakeComgate {
  port: number
  state: FakeComgateState
  pushes: PushAttempt[]
  /** Settles when every push in flight has finished. */
  settled: () => Promise<void>
  close: () => Promise<void>
}

const NORMAL_PUSH: PushPlan = { times: 1, delayMs: 0, drop: false, form: false }

const wait = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms)
  })

const readBody = async (req: IncomingMessage): Promise<string> => {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length
    if (size > MAX_BODY_BYTES) throw new Error('Body too large.')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks).toString('utf8')
}

const parseJson = (text: string): unknown => {
  try {
    return text === '' ? undefined : (JSON.parse(text) as unknown)
  } catch {
    return undefined
  }
}

const sendJson = (res: ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
  res.end(body === null ? undefined : JSON.stringify(body))
}

const sendHtml = (res: ServerResponse, status: number, html: string) => {
  res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
  res.end(html)
}

const redirect = (res: ServerResponse, location: string) => {
  res.writeHead(303, { Location: location, 'Cache-Control': 'no-store' })
  res.end()
}

/** Where a finished payment's page sends the payer: the shop's URL for that outcome, whatever its age. */
const finishedUrlOf = (payment: FakePayment): string | null => {
  if (payment.status === 'PAID') return payment.urlPaid
  return payment.status === 'CANCELLED' ? payment.urlCancelled : null
}

/** The page of a finished payment with no return URL to send the payer to. */
const finishedPage = (payment: FakePayment) =>
  payment.status === 'PAID'
    ? resultPage('Platba je zaplacená', 'Tuto platbu už nelze znovu zaplatit.', true, payment.urlPaid)
    : resultPage('Platba je zrušená', 'Tato platba už skončila a nelze ji zaplatit.', false, payment.urlCancelled)

/** Written to a temporary file first, so a crash mid-write never leaves half a state. */
const persistTo = (file: string, json: string) => {
  const temporary = `${file}.tmp`
  writeFileSync(temporary, json, 'utf8')
  renameSync(temporary, file)
}

const loadFrom = (file: string): FakeComgateSnapshot | null =>
  existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as FakeComgateSnapshot) : null

/** Posts to loopback with the centre's `Host`: node can't resolve `jih.localhost` everywhere (design §13.18). */
const postNotification = (notifyUrl: string, host: string | null, payload: string, form: boolean) =>
  new Promise<number | null>((resolve) => {
    const url = new URL(notifyUrl)
    const req = httpRequest(
      {
        hostname: url.hostname,
        port: url.port,
        path: `${url.pathname}${url.search}`,
        method: 'POST',
        headers: {
          'Content-Type': form ? 'application/x-www-form-urlencoded' : 'application/json',
          'Content-Length': Buffer.byteLength(payload),
          ...(host === null ? {} : { Host: host }),
        },
      },
      (res) => {
        res.resume()
        res.on('end', () => {
          resolve(res.statusCode ?? null)
        })
      },
    )
    req.on('error', () => {
      resolve(null)
    })
    req.end(payload)
  })

export const startFakeComgate = async ({
  port,
  notifyUrl,
  stateFile = null,
  unknownAsCancelled = false,
}: FakeComgateOptions): Promise<RunningFakeComgate> => {
  let origin = `http://${LOOPBACK}:${String(port)}`
  const pushes: PushAttempt[] = []
  const inFlight = new Set<Promise<void>>()
  let nextPush: PushPlan = NORMAL_PUSH
  let createAnswerDelayMs = 0
  let stopped = false

  const state = new FakeComgateState(origin)
  state.unknownAsCancelled = unknownAsCancelled
  const saved = stateFile === null ? null : loadFrom(stateFile)
  if (saved !== null) state.restore(saved)
  let persisted = JSON.stringify(state.snapshot())
  /** After every request and sweep, written only when something changed. */
  const persist = () => {
    if (stateFile === null) return
    const json = JSON.stringify(state.snapshot())
    if (json === persisted) return
    persistTo(stateFile, json)
    persisted = json
  }

  const deliverOnce = async (payment: FakePayment, form: boolean) => {
    const fields = state.notificationOf(payment)
    const payload = form ? new URLSearchParams(fields).toString() : JSON.stringify(fields)
    const host = payment.urlPaid === null ? null : new URL(payment.urlPaid).host
    for (let attempt = 1; attempt <= PUSH_ATTEMPTS && !stopped; attempt++) {
      const httpStatus = await postNotification(notifyUrl, host, payload, form)
      pushes.push({
        transId: payment.transId,
        status: payment.status,
        attempt,
        format: form ? 'form' : 'json',
        httpStatus,
      })
      if (httpStatus !== null && httpStatus >= 200 && httpStatus < 300) return
      if (attempt < PUSH_ATTEMPTS) await wait(PUSH_RETRY_MS)
    }
  }

  const track = (work: Promise<void>) => {
    inFlight.add(work)
    void work.finally(() => inFlight.delete(work))
  }

  /** The deliveries of one final state, per the plan the scenario set. */
  const push = (payment: FakePayment, plan: PushPlan) => {
    if (plan.drop) return
    track(
      (async () => {
        if (plan.delayMs > 0) await wait(plan.delayMs)
        for (let delivery = 0; delivery < plan.times; delivery++) await deliverOnce(payment, plan.form)
      })(),
    )
  }

  const pushNext = (payment: FakePayment) => {
    const plan = nextPush
    nextPush = NORMAL_PUSH
    push(payment, plan)
  }

  /**
   * - `POST /__control/next-push?drop=true|times=2|delayMs=5000|format=form`: how the next push behaves.
   * - `POST /__control/notify/:transId?times=2&format=form`: push the current final state again, now.
   * - `POST /__control/next-refund?mode=unknown|1402`, `POST /__control/next-create?mode=500|delay&ms=3000` (the
   *   transaction is created at once, its answer comes `ms` later).
   * - `POST /__control/pay/:transId` (also late money on a cancelled payment), `POST /__control/expire/:transId`.
   * - `POST /__control/accounts?merchant=&secret=`: add a merchant or rotate its secret.
   * - `POST /__control/published-ips?list=a/32,b/32`: what `/ips-v4` lists from now on.
   * - `GET /__control/payments[/:transId]`, with refunds and the pushes attempted. `POST /__control/reset`.
   */
  const control = (req: IncomingMessage, res: ServerResponse, url: URL): void => {
    const [, , action, transId] = url.pathname.split('/')
    const query = url.searchParams
    const planOf = (): PushPlan => ({
      times: Number(query.get('times') ?? 1),
      delayMs: Number(query.get('delayMs') ?? 0),
      drop: query.get('drop') === 'true',
      form: query.get('format') === 'form',
    })
    const ok = () => {
      sendJson(res, 200, { ok: true })
    }
    const payment = transId === undefined ? undefined : state.payments.get(transId)
    const key = `${req.method ?? ''} ${action ?? ''}`
    if (key === 'GET payments') {
      const view = (one: FakePayment) => ({
        ...one,
        pushes: pushes.filter((attempt) => attempt.transId === one.transId),
      })
      if (transId === undefined) {
        sendJson(res, 200, [...state.payments.values()].map(view))
      } else if (payment) {
        sendJson(res, 200, view(payment))
      } else {
        sendJson(res, 404, { error: 'No such payment.' })
      }
      return
    }
    if (key === 'POST next-push') {
      nextPush = planOf()
      ok()
      return
    }
    if (key === 'POST next-create') {
      if (query.get('mode') === 'delay') createAnswerDelayMs = Number(query.get('ms') ?? 0)
      else state.failNextCreate()
      ok()
      return
    }
    if (key === 'POST next-refund') {
      state.answerNextRefund((query.get('mode') ?? 'unknown') as FakeRefundOutcome)
      ok()
      return
    }
    if (key === 'POST accounts') {
      state.setAccount(query.get('merchant') ?? '', query.get('secret') ?? '')
      ok()
      return
    }
    if (key === 'POST published-ips') {
      state.publishedIps = (query.get('list') ?? '').split(',')
      ok()
      return
    }
    if (key === 'POST reset') {
      state.reset()
      pushes.length = 0
      nextPush = NORMAL_PUSH
      ok()
      return
    }
    if (!payment) {
      sendJson(res, 404, { error: 'No such payment or action.' })
      return
    }
    if (key === 'POST notify') {
      if (payment.status === 'PENDING') {
        sendJson(res, 409, { error: 'Only a final state is pushed.' })
        return
      }
      push(payment, planOf())
      ok()
      return
    }
    if (key === 'POST pay' && (state.pay(transId ?? '') ?? state.payLate(transId ?? ''))) {
      pushNext(payment)
      ok()
      return
    }
    if (key === 'POST expire' && state.cancelByPayer(transId ?? '')) {
      pushNext(payment)
      ok()
      return
    }
    sendJson(res, 409, { error: `Not possible in ${payment.status}.` })
  }

  /** The page: `GET /pay/:transId`, and its two buttons. A push first, then back to the shop, as the real gateway does. */
  const page = (req: IncomingMessage, res: ServerResponse, url: URL): void => {
    const [, , transId, outcome] = url.pathname.split('/')
    const payment = state.payments.get(transId ?? '')
    if (!payment) {
      sendHtml(res, 404, resultPage('Platba nenalezena', 'Tuto platbu brána nezná, nebo už vypršela.', false))
      return
    }
    // A finished payment opened or pressed again (another tab, back, "continue" on the shop): back to the shop.
    const finished = () => {
      const url = finishedUrlOf(payment)
      if (url === null) sendHtml(res, 409, finishedPage(payment))
      else redirect(res, url)
    }
    if (req.method === 'GET') {
      if (payment.status === 'PENDING') sendHtml(res, 200, paymentPage(payment))
      else finished()
      return
    }
    const settled = outcome === 'paid' ? state.pay(transId ?? '') : state.cancelByPayer(transId ?? '')
    if (!settled) {
      finished()
      return
    }
    pushNext(payment)
    const returnUrl = state.returnUrlOf(payment)
    if (returnUrl === null) sendHtml(res, 200, finishedPage(payment))
    else redirect(res, returnUrl)
  }

  const route = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const url = new URL(req.url ?? '/', origin)
    if (url.pathname.startsWith('/__control/')) {
      control(req, res, url)
    } else if (url.pathname === '/ips-v4') {
      res.writeHead(200, { 'Content-Type': 'text/plain' })
      res.end(`${state.publishedIps.join('\n')}\n`)
    } else if (url.pathname.startsWith('/pay/')) {
      page(req, res, url)
    } else {
      const { status, body } = state.handle({
        method: req.method ?? 'GET',
        path: url.pathname,
        authorization: req.headers.authorization ?? null,
        body: parseJson(await readBody(req)),
      })
      if (url.pathname.endsWith('/payment.json') && createAnswerDelayMs > 0) {
        const delay = createAnswerDelayMs
        createAnswerDelayMs = 0
        await wait(delay)
      }
      sendJson(res, status, body)
    }
  }

  const server: Server = createServer((req, res) => {
    route(req, res)
      .then(persist)
      .catch((err: unknown) => {
        const message = err instanceof Error ? err.message : String(err)
        if (res.headersSent) process.stderr.write(`Fake Comgate: ${message}\n`)
        else sendJson(res, 500, { error: message })
      })
  })
  await new Promise<void>((resolve) => server.listen(port, LOOPBACK, resolve))
  const boundPort = (server.address() as AddressInfo).port
  // Known only now when listening on an ephemeral port.
  origin = `http://${LOOPBACK}:${String(boundPort)}`
  state.pageOrigin = origin

  const sweep = setInterval(() => {
    for (const payment of state.takeExpired()) pushNext(payment)
    try {
      persist()
    } catch (err: unknown) {
      process.stderr.write(`Fake Comgate: ${err instanceof Error ? err.message : String(err)}\n`)
    }
  }, EXPIRY_SWEEP_MS)
  sweep.unref()

  return {
    port: boundPort,
    state,
    pushes,
    settled: async () => {
      while (inFlight.size > 0) await Promise.all(inFlight)
    },
    close: async () => {
      stopped = true
      clearInterval(sweep)
      await new Promise<void>((resolve, reject) => {
        server.close((err) => {
          if (err) reject(err)
          else resolve()
        })
        server.closeAllConnections()
      })
    },
  }
}

if (require.main === module) {
  const port = Number(process.env.FAKE_COMGATE_PORT ?? DEFAULT_PORT)
  const notifyUrl = process.env.FAKE_COMGATE_NOTIFY_URL ?? DEFAULT_NOTIFY_URL
  const stateFile = process.env.FAKE_COMGATE_STATE_FILE ?? ''
  const unknownAsCancelled = process.env.FAKE_COMGATE_UNKNOWN_AS_CANCELLED === '1'
  startFakeComgate({ port, notifyUrl, stateFile: stateFile === '' ? null : stateFile, unknownAsCancelled })
    .then(({ port: bound, state }) => {
      process.stdout.write(`Fake Comgate on http://${LOOPBACK}:${String(bound)}/v2.0, pushing to ${notifyUrl}\n`)
      if (stateFile !== '') process.stdout.write(`State in ${stateFile}: ${String(state.payments.size)} payment(s)\n`)
      if (unknownAsCancelled) process.stdout.write('An unknown transaction answers as cancelled\n')
    })
    .catch((err: unknown) => {
      process.stderr.write(`Fake Comgate failed: ${err instanceof Error ? err.message : String(err)}\n`)
      process.exitCode = 1
    })
}
