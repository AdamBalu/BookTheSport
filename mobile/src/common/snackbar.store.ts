import { create } from 'zustand'

export type SnackbarVariant = 'success' | 'error' | 'info'

// common/snackbar.store.ts — app-shell state driving the one <SnackbarHost> (mobile's notistack equivalent).
type SnackbarState = {
  message: string | null
  variant: SnackbarVariant
  show: (message: string, variant?: SnackbarVariant) => void
  hide: () => void
}

export const useSnackbarStore = create<SnackbarState>()((set) => ({
  message: null,
  variant: 'info',
  show: (message, variant = 'info') => {
    set({ message, variant })
  },
  hide: () => {
    set({ message: null })
  },
}))

/** For non-React callers (the outbox replay). Components use the hook. */
export const showSnackbar = (message: string, variant?: SnackbarVariant) => {
  useSnackbarStore.getState().show(message, variant)
}
