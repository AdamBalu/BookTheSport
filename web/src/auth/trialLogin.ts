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
