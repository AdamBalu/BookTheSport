import { http, HttpResponse } from 'msw'

import { FakeComgateState, FakeRequest } from './state'

// Literal test/config/.env.test value: a changed client config must fail these handlers, not pass silently.
const API_ORIGIN = 'http://comgate.bookthesport.test'

interface RecordedRequest extends FakeRequest {
  accept: string | null
}

class ComgateFake extends FakeComgateState {
  requests: RecordedRequest[] = []
  private createAnswerHold: { reached: () => void; released: Promise<void> } | null = null

  constructor() {
    super('http://fake-comgate-page.bookthesport.test')
  }

  override reset(): void {
    super.reset()
    this.requests = []
    this.createAnswerHold = null
  }

  /** The next create happens here, but its answer waits for `release`: a slow gateway, without a timer. */
  holdNextCreateAnswer(): { reached: Promise<void>; release: () => void } {
    let release: () => void = () => undefined
    const released = new Promise<void>((resolve) => {
      release = resolve
    })
    let markReached: () => void = () => undefined
    const reached = new Promise<void>((resolve) => {
      markReached = resolve
    })
    this.createAnswerHold = { reached: markReached, released }
    return { reached, release }
  }

  /** Runs after the fake has answered a create, so the transaction exists while the answer is on its way. */
  async waitOutCreateHold(request: FakeRequest): Promise<void> {
    const hold = this.createAnswerHold
    if (hold === null || !request.path.endsWith('/payment.json')) return
    this.createAnswerHold = null
    hold.reached()
    await hold.released
  }
}

/** Shared by the suites of one spec file; each resets it. A push never leaves it: suites post to the route themselves. */
export const comgateFake = new ComgateFake()

export const comgateHandlers = [
  http.get(`${API_ORIGIN}/ips-v4`, () => HttpResponse.text(`${comgateFake.publishedIps.join('\n')}\n`)),
  http.all(`${API_ORIGIN}/v2.0/*`, async ({ request }) => {
    const text = request.method === 'GET' ? '' : await request.text()
    const fakeRequest: FakeRequest = {
      method: request.method,
      path: new URL(request.url).pathname,
      authorization: request.headers.get('authorization'),
      body: text === '' ? undefined : (JSON.parse(text) as unknown),
    }
    comgateFake.requests.push({ ...fakeRequest, accept: request.headers.get('accept') })
    const { status, body } = comgateFake.handle(fakeRequest)
    await comgateFake.waitOutCreateHold(fakeRequest)
    return body === null ? new HttpResponse(null, { status }) : HttpResponse.json(body, { status })
  }),
]
