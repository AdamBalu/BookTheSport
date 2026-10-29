const OIDC_PARAMS = ['code', 'state', 'error', 'error_description', 'session_state', 'iss']
const FIRST_PRINTABLE = 0x20
const DELETE = 0x7f

// Whitespace and control characters (incl. a tab or newline a browser would drop from "/\t/evil.test").
const hasUnsafeCharacter = (path: string) =>
  /\s/u.test(path) ||
  Array.from({ length: path.length }, (_, index) => path.charCodeAt(index)).some(
    (code) => code < FIRST_PRINTABLE || code === DELETE,
  )

// Only a same-origin path survives the sign-in round trip; anything else (//host, https://host, /\host) lands on "/".
export const safeReturnTo = (state: unknown): string => {
  const returnTo = typeof state === 'object' && state !== null && 'returnTo' in state ? state.returnTo : undefined
  if (typeof returnTo !== 'string' || !returnTo.startsWith('/')) return '/'
  if (returnTo.startsWith('//') || returnTo.startsWith('/\\') || hasUnsafeCharacter(returnTo)) return '/'
  return returnTo
}

// The page to come back to after sign-in, without the parameters of a previous (possibly failed) callback.
export const returnPath = (pathname: string, search: string) => {
  const params = new URLSearchParams(search)
  for (const name of OIDC_PARAMS) params.delete(name)
  const query = params.toString()
  return query ? `${pathname}?${query}` : pathname
}
