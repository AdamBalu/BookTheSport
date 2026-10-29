import { START_ROUTE } from 'src/app/routes'

const OIDC_PARAMS = ['code', 'state', 'error', 'error_description', 'session_state', 'iss']
const FIRST_PRINTABLE = 0x20
const DELETE = 0x7f

// Whitespace and control characters (incl. a tab or newline a browser would drop from "/\t/evil.test").
const hasUnsafeCharacter = (path: string) =>
  /\s/u.test(path) ||
  Array.from({ length: path.length }, (_, index) => path.charCodeAt(index)).some(
    (code) => code < FIRST_PRINTABLE || code === DELETE,
  )

// Only a same-origin path survives the sign-in round trip; anything else (//host, https://host, /\host) lands on the
// start page.
export const safeReturnTo = (state: unknown): string => {
  const returnTo = typeof state === 'object' && state !== null && 'returnTo' in state ? state.returnTo : undefined
  if (typeof returnTo !== 'string' || !returnTo.startsWith('/')) return START_ROUTE
  if (returnTo.startsWith('//') || returnTo.startsWith('/\\') || hasUnsafeCharacter(returnTo)) return START_ROUTE
  return returnTo
}

// The page to come back to after sign-in, without the parameters of a previous (possibly failed) callback.
export const returnPath = (pathname: string, search: string) => {
  const params = new URLSearchParams(search)
  for (const name of OIDC_PARAMS) params.delete(name)
  const query = params.toString()
  return query ? `${pathname}?${query}` : pathname
}

const carriesCallback = (params: URLSearchParams) => params.has('state') && (params.has('code') || params.has('error'))

// The identity provider answers on the redirect URI (the origin); the callback is finished on the start page.
export const isSignInCallback = (search: string, hash: string) =>
  carriesCallback(new URLSearchParams(search)) || carriesCallback(new URLSearchParams(hash.replace(/^#/u, '')))
