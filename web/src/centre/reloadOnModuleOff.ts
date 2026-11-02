import { apiErrorCode } from 'src/utils/apiError'

const LAST_RELOAD_KEY = 'bts-module-off-reload'
// The resolver's cache lives this long: a reload inside it could boot with the same modules.
const RELOAD_GUARD_MS = 60_000

// A module switched off under an open tab: the fresh boot script hides what is gone (design §9.7). Without storage there is
// no way to tell a first reload from a loop, so nothing happens and the screen shows its own error.
export const reloadOnModuleOff = (error: unknown) => {
  if (apiErrorCode(error) !== 'MODULE_OFF') return
  try {
    const last = Number(window.sessionStorage.getItem(LAST_RELOAD_KEY))
    if (Date.now() - last < RELOAD_GUARD_MS) return
    window.sessionStorage.setItem(LAST_RELOAD_KEY, String(Date.now()))
  } catch {
    return
  }
  window.location.reload()
}
