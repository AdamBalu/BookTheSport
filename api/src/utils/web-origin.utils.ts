import { PublicWebConfigData } from '../config/app-config.service'

/**
 * A centre's public web origin, `<PUBLIC_WEB_SCHEME>://<host>[:PUBLIC_WEB_PORT]`, without a trailing slash. Built from
 * a validated host and config only, never from the raw Host or X-Forwarded-* headers.
 */
export const webOriginOf = (publicWeb: PublicWebConfigData, host: string): string =>
  `${publicWeb.scheme}://${host}${publicWeb.port === undefined ? '' : `:${String(publicWeb.port)}`}`
