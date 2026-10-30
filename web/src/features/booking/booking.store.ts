import { create } from 'zustand'

// The order the picker last held (HIGH review fix): released before the next hold, so a customer who left a checkout
// some way the checkout could not see never holds courts twice.
type HeldOrderState = { orderId: string | null; remember: (orderId: string | null) => void }

export const useHeldOrderStore = create<HeldOrderState>()((set) => ({
  orderId: null,
  remember: (orderId) => {
    set({ orderId })
  },
}))
