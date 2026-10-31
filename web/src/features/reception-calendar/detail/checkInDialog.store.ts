import { create } from 'zustand'

// Which booking the calendar's check-in dialog is open for: the panel and the hover card open it, and it outlives both.
type CheckInDialogState = { bookingId: string | null; open: (bookingId: string) => void; close: () => void }

export const useCheckInDialogStore = create<CheckInDialogState>()((set) => ({
  bookingId: null,
  open: (bookingId) => {
    set({ bookingId })
  },
  close: () => {
    set({ bookingId: null })
  },
}))
