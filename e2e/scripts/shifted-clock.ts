import { createRequire } from 'node:module'

// Preload for the api and its seed and cron runs (`node --require`), for the check-in specs' throwaway stack: moves Date
// by SHIFT_MS, so the seed's K bookings land inside opening hours whatever the hour of the run. Keycloak works on the
// real clock, so JWT expiry stays on it. Never used on the shared dev database (web/support/check-in.ts).

type Verify = (token: string, key: unknown, options: object, callback: unknown) => unknown

const shift = Number(process.env.SHIFT_MS ?? 0)
const RealDate = Date

class ShiftedDate extends RealDate {
  constructor(...args: number[]) {
    if (args.length === 0) super(RealDate.now() + shift)
    else super(...(args as [number]))
  }

  static override now() {
    return RealDate.now() + shift
  }
}

globalThis.Date = ShiftedDate as DateConstructor

try {
  // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment -- the api's own copy, untyped from this workspace
  const jwt: { verify: Verify } = createRequire(`${process.cwd()}/`)('jsonwebtoken')
  const { verify } = jwt
  jwt.verify = (token, key, options, callback) =>
    verify(token, key, { ...options, clockTimestamp: Math.floor(RealDate.now() / 1000) }, callback)
} catch {
  // A seed or cron run has no jsonwebtoken to adjust.
}
