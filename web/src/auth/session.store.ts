import { create } from 'zustand'

// 'redirect': back to sign-in once; 'signedOut': the session ended again right after that redirect, so no second one.
type SessionEnd = 'redirect' | 'signedOut'

type SessionState = {
  ended: SessionEnd | null
  end: (how: SessionEnd) => void
  reset: () => void
}

// Set when the api no longer accepts the session (a 401 that a silent renewal did not fix); cleared by a new sign-in.
export const useSessionStore = create<SessionState>()((set) => ({
  ended: null,
  end: (how) => {
    set({ ended: how })
  },
  reset: () => {
    set({ ended: null })
  },
}))
