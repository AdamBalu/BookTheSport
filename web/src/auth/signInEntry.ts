const STARTED_KEY = 'btsSignInStarted'

const entryState = () => (window.history.state ?? {}) as Record<string, unknown>

const writeEntry = (state: Record<string, unknown>) => {
  window.history.replaceState(state, '')
}

// Kept on the history entry that left for the sign-in page: it survives a reload and the browser's back button, and a
// later visit to the same address is a new entry without it.
export const signInStartedHere = () => entryState()[STARTED_KEY] === true

export const markSignInStarted = () => {
  writeEntry({ ...entryState(), [STARTED_KEY]: true })
}

export const clearSignInStarted = () => {
  writeEntry({ ...entryState(), [STARTED_KEY]: false })
}
