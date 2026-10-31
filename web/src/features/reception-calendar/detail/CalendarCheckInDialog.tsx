import { CheckInDialog } from 'src/components/check-in/CheckInDialog'

import { useCheckInDialogStore } from './checkInDialog.store'

// G-K14: check-in without a code from the calendar's panel and hover card.
export const CalendarCheckInDialog = () => {
  const bookingId = useCheckInDialogStore((state) => state.bookingId)
  const close = useCheckInDialogStore((state) => state.close)
  return <CheckInDialog bookingId={bookingId} onClose={close} />
}
