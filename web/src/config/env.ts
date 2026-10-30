// src/config/env.ts — the only reader of window.__ENV__; invalid config fails at boot
import { z } from 'zod'

const EnvSchema = z.object({
  // An absolute URL, or a same-origin path such as /api (ADR-0009).
  API_URL: z.union([z.url(), z.string().regex(/^\/(?![/\\])/)]),
  OIDC_AUTHORITY: z.url(),
  OIDC_CLIENT_ID: z.string().min(1),
  SENTRY_DSN: z.url().optional(),
  SENTRY_ENVIRONMENT: z.string().min(1).optional(),
  // The platform console's host (design §2), lower-cased like location.hostname; every other host serves the centre
  // app.
  PLATFORM_HOST: z.string().min(1).toLowerCase().optional(),
})

export type Env = z.infer<typeof EnvSchema>
export const env: Env = EnvSchema.parse((window as unknown as { __ENV__?: unknown }).__ENV__)
