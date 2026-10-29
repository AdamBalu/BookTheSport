import Constants from 'expo-constants'
import { z } from 'zod'

// The only reader of Constants.expoConfig.extra (populated by app.config.ts per EAS profile); invalid config fails at boot.
const EnvSchema = z.object({
  API_URL: z.url(),
  OIDC_AUTHORITY: z.url(),
  OIDC_CLIENT_ID: z.string().min(1),
  SENTRY_DSN: z.url().optional(), // absent → Sentry disabled (local dev)
  SENTRY_ENVIRONMENT: z.string().min(1).optional(),
})

export type Env = z.infer<typeof EnvSchema>
export const env: Env = EnvSchema.parse(Constants.expoConfig?.extra)
