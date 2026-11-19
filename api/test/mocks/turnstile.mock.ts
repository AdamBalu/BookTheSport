import { HttpStatus } from '@nestjs/common'
import { http, HttpResponse } from 'msw'

// Literal test/config/.env.test values: a changed client config must fail these handlers, not pass silently.
const VERIFY_URL = 'http://turnstile.bookthesport.test/turnstile/v0/siteverify'
const SECRET = 'test-turnstile-secret-throwaway'
/** The site host and widget action a passing answer names (TRIAL_SIGNUP_SITE_HOSTS, the trial action). */
const SITE_HOST = 'www.bookthesport.test'
const ACTION = 'trial'

/** What the next answers say: a pass, a refusal, or a pass solved elsewhere (another site or another action). */
type TurnstileMode = 'pass' | 'reject' | 'otherHost' | 'otherAction' | 'down'

interface VerifyRequest {
  secret: unknown
  response: unknown
}

/** Cloudflare's siteverify: answers by `mode`; a wrong secret is refused as Cloudflare refuses it. */
class TurnstileFake {
  mode: TurnstileMode = 'pass'
  requests: VerifyRequest[] = []

  reset(): void {
    this.mode = 'pass'
    this.requests = []
  }
}

export const turnstileFake = new TurnstileFake()

export const turnstileHandlers = [
  http.post(VERIFY_URL, async ({ request }) => {
    const body = (await request.json()) as VerifyRequest
    turnstileFake.requests.push(body)
    if (turnstileFake.mode === 'down') return new HttpResponse(null, { status: HttpStatus.SERVICE_UNAVAILABLE })
    if (body.secret !== SECRET) {
      return HttpResponse.json({ success: false, 'error-codes': ['invalid-input-secret'] })
    }
    if (turnstileFake.mode === 'reject') {
      return HttpResponse.json({ success: false, 'error-codes': ['invalid-input-response'] })
    }
    return HttpResponse.json({
      success: true,
      'error-codes': [],
      challenge_ts: new Date().toISOString(),
      hostname: turnstileFake.mode === 'otherHost' ? 'evil.example' : SITE_HOST,
      action: turnstileFake.mode === 'otherAction' ? 'login' : ACTION,
    })
  }),
]
