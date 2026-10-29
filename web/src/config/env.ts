// src/config/env.ts — the only reader of window.__ENV__; invalid config fails at boot
import { z } from 'zod'

const EnvSchema = z.object({
  API_URL: z.url(),
  OIDC_AUTHORITY: z.url(),
  OIDC_CLIENT_ID: z.string().min(1),
  SENTRY_DSN: z.url().optional(),
  SENTRY_ENVIRONMENT: z.string().min(1).optional(),
})

export type Env = z.infer<typeof EnvSchema>
export const env: Env = EnvSchema.parse((window as unknown as { __ENV__?: unknown }).__ENV__)
