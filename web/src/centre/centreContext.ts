import * as Sentry from '@sentry/react'

import { CentreContextGetResponse } from 'src/api/zod/centre-context/centre-context.zod'

import type { CentreContextDto } from 'src/api/model'

export type CentreContextResult =
  { kind: 'ok'; centre: CentreContextDto } | { kind: 'notFound' } | { kind: 'invalid' } | { kind: 'unavailable' }

// The only reader of window.__CENTRE_CONTEXT__, set by /api/centre-context.js before the bundle (ADR-0011).
// undefined: the script never ran (network, 429, 5xx); null: the address resolves to no centre.
export const readCentreContext = (): CentreContextResult => {
  const raw = (window as { __CENTRE_CONTEXT__?: unknown }).__CENTRE_CONTEXT__
  if (raw === undefined) return { kind: 'unavailable' }
  if (raw === null) return { kind: 'notFound' }
  const parsed = CentreContextGetResponse.safeParse(raw)
  if (parsed.success) return { kind: 'ok', centre: parsed.data }
  Sentry.captureMessage('window.__CENTRE_CONTEXT__ does not match CentreContextDto', 'error')
  return { kind: 'invalid' }
}
