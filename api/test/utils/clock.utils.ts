/** Everything but `Date` keeps running for real: PGlite, supertest and Nest need their timers and microtasks. */
const REAL = [
  'setTimeout',
  'clearTimeout',
  'setInterval',
  'clearInterval',
  'setImmediate',
  'clearImmediate',
  'nextTick',
  'queueMicrotask',
  'hrtime',
  'performance',
  'requestAnimationFrame',
  'cancelAnimationFrame',
  'requestIdleCallback',
  'cancelIdleCallback',
] as const

/**
 * Freezes `Date` (and only `Date`) at `instant`, so a spec that reasons about "today" at a centre never straddles a
 * local midnight. Pair with `jest.useRealTimers()` in `afterEach`.
 */
export function freezeDate(instant: string): void {
  jest.useFakeTimers({ now: new Date(instant), doNotFake: [...REAL] })
}
