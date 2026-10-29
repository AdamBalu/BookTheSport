import { create } from 'zustand'

type TwoFactorState = {
  required: boolean
  require: () => void
}

// Set by the global query error hook when the api answers 403 TWO_FACTOR_REQUIRED.
export const useTwoFactorStore = create<TwoFactorState>()((set) => ({
  required: false,
  require: () => {
    set({ required: true })
  },
}))
