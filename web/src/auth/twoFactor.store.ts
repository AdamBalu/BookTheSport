import { create } from 'zustand'

type TwoFactorState = {
  required: boolean
  require: () => void
  reset: () => void
}

// Set by the global query error hook when the api answers 403 TWO_FACTOR_REQUIRED; cleared by every new sign-in.
export const useTwoFactorStore = create<TwoFactorState>()((set) => ({
  required: false,
  require: () => {
    set({ required: true })
  },
  reset: () => {
    set({ required: false })
  },
}))
