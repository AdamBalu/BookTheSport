import { http, HttpResponse } from 'msw'

import { FakeComgateState, FakeRequest } from './state'

// Literal test/config/.env.test value: a changed client config must fail these handlers, not pass silently.
const API_ORIGIN = 'http://comgate.bookthesport.test'

interface RecordedRequest extends FakeRequest {
  accept: string | null
}

class ComgateFake extends FakeComgateState {
  requests: RecordedRequest[] = []

  constructor() {
    super('http://fake-comgate-page.bookthesport.test')
  }

  override reset(): void {
    super.reset()
    this.requests = []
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
    return body === null ? new HttpResponse(null, { status }) : HttpResponse.json(body, { status })
  }),
]
