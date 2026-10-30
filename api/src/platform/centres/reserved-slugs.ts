/**
 * Design §2: slugs a centre can never take, because the label names (or may one day name) a platform host under a
 * centre base domain. The first label of `PLATFORM_HOST` is reserved as well (`reservedSlugsFor`).
 */
const RESERVED_SLUGS: readonly string[] = ['platform', 'www', 'api', 'admin', 'app', 'auth', 'id', 'mail', 'static']

/** Every reserved slug, given the configured `PLATFORM_HOST`. */
export const reservedSlugsFor = (platformHost: string): Set<string> =>
  new Set([...RESERVED_SLUGS, platformHost.toLowerCase().split('.')[0] ?? ''])
