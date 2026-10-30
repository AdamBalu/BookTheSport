import { useLastNonNull } from 'src/components/useLastNonNull'

import { NewBookingForm } from './NewBookingForm'

import type { NewBookingTarget } from './newBooking.model'
import type { DeskPayment, ReceptionBookingDto } from 'src/api/model'

type NewBookingDialogProps = {
  // What opened it (a slot's "+", the header's "Nová rezervace", D10); null while closed.
  target: NewBookingTarget | null
  onClose: () => void
  // §7.3: payments opens "Přijmout platbu" for an at-desk create here.
  onCreated?: (booking: ReceptionBookingDto, payment: DeskPayment) => void
}

// The desk's new booking dialog: every opening starts from its own target; the last one stays drawn while it closes.
export const NewBookingDialog = ({ target, onClose, onCreated }: NewBookingDialogProps) => {
  const shown = useLastNonNull(target)
  if (!shown) return null
  return (
    <NewBookingForm
      key={JSON.stringify(shown)}
      open={target !== null}
      target={shown}
      onClose={onClose}
      onCreated={onCreated}
    />
  )
}
