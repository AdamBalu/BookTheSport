import type { Breadcrumb } from '@sentry/react'

const TRIAL_LOGIN = '#trial-login='

const decoded = (value: string) => {
  try {
    return decodeURIComponent(value).trim()
  } catch {
    return ''
  }
}

// The trial site opens a new trial centre with its username in the fragment, which no server or log ever sees. It leaves
// the address before anything else reads it, so a reload, a bookmark or a shared link never carries it.
export const takeTrialLogin = (): string | null => {
  const { hash, pathname, search } = window.location
  if (!hash.startsWith(TRIAL_LOGIN)) return null
  window.history.replaceState(window.history.state, '', `${pathname}${search}`)
  return decoded(hash.slice(TRIAL_LOGIN.length)) || null
}

const TRIAL_LOGIN_VALUE = /trial-login=[^&\s"']*/g

const scrubbed = <V>(value: V): V =>
  typeof value === 'string' ? (value.replace(TRIAL_LOGIN_VALUE, 'trial-login=[Filtered]') as V) : value

// Sentry's breadcrumbs keep the addresses a page went through. `takeTrialLogin` runs before Sentry starts, so none should
// carry the username; this is the backup if one ever does.
export const scrubTrialLogin = (breadcrumb: Breadcrumb): Breadcrumb => ({
  ...breadcrumb,
  ...(breadcrumb.message === undefined ? {} : { message: scrubbed(breadcrumb.message) }),
  ...(breadcrumb.data === undefined
    ? {}
    : { data: Object.fromEntries(Object.entries(breadcrumb.data).map(([key, value]) => [key, scrubbed(value)])) }),
})
