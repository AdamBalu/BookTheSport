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
