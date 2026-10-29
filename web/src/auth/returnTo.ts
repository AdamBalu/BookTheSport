// Only a same-origin path survives the sign-in round trip; anything else (//host, https://host, /\host) lands on "/".
export const safeReturnTo = (state: unknown): string => {
  const returnTo = typeof state === 'object' && state !== null && 'returnTo' in state ? state.returnTo : undefined
  if (typeof returnTo !== 'string' || !returnTo.startsWith('/')) return '/'
  if (returnTo.startsWith('//') || returnTo.startsWith('/\\')) return '/'
  return returnTo
}
