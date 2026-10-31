import { http, HttpResponse } from 'msw'

import type { SelfCheckInResultDto } from 'src/api/model'

const SELF_CHECK_IN_URL = 'http://localhost/api/self-check-in'

export const KIOSK_TOKEN = 'k'.repeat(43)
export const KIOSK_QR = 'a'.repeat(43)
export const OTHER_QR = 'b'.repeat(43)
export const THIRD_QR = 'c'.repeat(43)

export const janaCheckedIn: SelfCheckInResultDto = {
  outcome: 'checked_in',
  firstName: 'Jana',
  activityName: 'Badminton',
  resourceNames: ['Kurt 1'],
  startMinute: 18 * 60,
  endMinute: 19 * 60,
}

type SelfCheckInRequest = { qr: string; kioskToken: string | null; authorization: string | null }

// POST /self-check-in, recording what each scan sent. The answer is the scenario's.
export const selfCheckInHandler = (answer: () => Response | Promise<Response>) => {
  const requests: SelfCheckInRequest[] = []
  const handler = http.post(SELF_CHECK_IN_URL, async ({ request }) => {
    const { qr } = (await request.json()) as { qr: string }
    requests.push({
      qr,
      kioskToken: request.headers.get('X-Kiosk-Token'),
      authorization: request.headers.get('Authorization'),
    })
    return answer()
  })
  return { handler, requests }
}

export const answered = (result: SelfCheckInResultDto) => () => HttpResponse.json(result)
