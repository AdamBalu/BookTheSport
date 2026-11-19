/**
 * Design §2: slugs a centre can never take, because the label names (or may one day name) a platform host under a
 * centre base domain. The first label of `PLATFORM_HOST` is reserved as well (`reservedSlugsFor`).
 */
const RESERVED_SLUGS: readonly string[] = [
  'platform',
  'www',
  'api',
  'admin',
  'app',
  'auth',
  'id',
  'mail',
  'static',
  // Trial design §3.1: trial centres are `trial-<token>`; the bare label stays the platform's.
  'trial',
]

/** Every reserved slug, given the configured `PLATFORM_HOST`. */
export const reservedSlugsFor = (platformHost: string): Set<string> =>
  new Set([...RESERVED_SLUGS, platformHost.toLowerCase().split('.')[0] ?? ''])

/** Trial design §3.1: the prefix of every trial centre's slug, which only the trial provisioning hands out. */
export const TRIAL_SLUG_PREFIX = 'trial-'

/** A console-created centre never takes a trial's slug shape, so a `trial-…` host is always a trial. */
export const isTrialSlug = (slug: string): boolean => slug.startsWith(TRIAL_SLUG_PREFIX)
