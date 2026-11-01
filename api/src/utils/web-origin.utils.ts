import { PublicWebConfigData } from '../config/app-config.service'

/**
 * A centre's public web origin, `<PUBLIC_WEB_SCHEME>://<host>[:PUBLIC_WEB_PORT]`, without a trailing slash. Built from
 * a validated host and config only, never from the raw Host or X-Forwarded-* headers.
 */
export const webOriginOf = (publicWeb: PublicWebConfigData, host: string): string =>
  `${publicWeb.scheme}://${host}${publicWeb.port === undefined ? '' : `:${String(publicWeb.port)}`}`

/** Design §4: a centre's web hosts, `<slug>.<every base domain>`, plus the custom domain. */
export const centreWebHosts = (
  centre: { slug: string; customDomain: string | null },
  baseDomains: string[],
): string[] => {
  const hosts = baseDomains.map((domain) => `${centre.slug}.${domain}`)
  return centre.customDomain === null ? hosts : [...hosts, centre.customDomain]
}

/**
 * Notifications design §2.5: the host a link to a centre names, in an e-mail or in the console. In stage and production
 * the custom domain when set, otherwise `<slug>.<first base domain>`; elsewhere always the latter, because a custom
 * domain opens nowhere in dev.
 */
export const centreLinkHost = (
  centre: { slug: string; customDomain: string | null },
  baseDomains: string[],
  env: string,
): string => {
  if (centre.customDomain !== null && ['stage', 'production'].includes(env)) return centre.customDomain
  return `${centre.slug}.${baseDomains[0]?.toLowerCase() ?? ''}`
}
