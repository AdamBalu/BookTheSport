import { PROFILE_ROUTE } from 'src/app/routes'

export type DeleteScope = 'centre' | 'everywhere'

const DELETE_PARAM = 'delete'
const SCOPES: readonly DeleteScope[] = ['centre', 'everywhere']

// The open dialog lives in the address, so it opens again by itself when the customer comes back from re-signing in.
export const deleteScopeOf = (params: URLSearchParams) =>
  SCOPES.find((scope) => scope === params.get(DELETE_PARAM)) ?? null

export const withDeleteScope = (params: URLSearchParams, scope: DeleteScope | null) => {
  const next = new URLSearchParams(params)
  if (scope) next.set(DELETE_PARAM, scope)
  else next.delete(DELETE_PARAM)
  return next
}

export const deleteDialogPath = (scope: DeleteScope) => `${PROFILE_ROUTE}?${DELETE_PARAM}=${scope}`
