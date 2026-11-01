import { useTranslation } from 'react-i18next'
import { generatePath } from 'react-router'
import { Typography } from '@mui/material'

import { CUSTOMER_ROUTE } from 'src/app/routes'
import { useMoney } from 'src/centre/useMoney'
import { Avatar } from 'src/components/Avatar'
import { Tight } from 'src/components/booking-fees/FeeDialogParts.styles'
import { NoShowDialog } from 'src/components/booking-fees/NoShowDialog'
import { UndoCheckInDialog } from 'src/components/check-in/UndoCheckInDialog'
import { AlertIcon, ChevronRightIcon, ClockIcon, CourtIcon, InfoIcon } from 'src/components/icons/icons'
import { Notice } from 'src/components/Notice'
import { TakePaymentDialog } from 'src/components/payment/TakePaymentDialog'
import { formatBookingWhen } from 'src/utils/bookingFormat'
import { initials } from 'src/utils/initials'
import { formatMinute } from 'src/utils/localTime'
import { formatPhone } from 'src/utils/phone'

import { MoveNote } from '../move/MoveNote'
import { actionable } from './bookingActions'
import { BookingHistory } from './BookingHistory'
import { CustomerLink, IconLine } from './BookingPanel.styles'
import { CancelDialog } from './CancelDialog'
import { useCheckInDialogStore } from './checkInDialog.store'
import { PanelActions } from './PanelActions'
import { PanelMoney } from './PanelMoney'
import { PanelPayments } from './PanelPayments'
import { ReturnUsesDialog } from './ReturnUsesDialog'
import { SiblingCourts } from './SiblingCourts'

import type { ReceptionBookingDto } from 'src/api/model'

export type PanelDialog = 'noShow' | 'cancel' | 'undoCheckIn' | 'takePayment' | 'returnUses'

export type PanelBodyProps = {
  booking: ReceptionBookingDto
  // The panel holds it: the body starts over when the panel moves into its drawer, and a dialog stays open across that.
  dialog: PanelDialog | null
  setDialog: (dialog: PanelDialog | null) => void
  // The panel is re-reading the booking.
  reading: boolean
  // BOOKING_CHANGED came back: the short note on top (G-R23).
  changed: boolean
  moving: boolean
  onMove: () => void
  onCancelMove: () => void
  onChanged: () => void
  onAct: () => void
}

const usePlaceNote = () => {
  const { t } = useTranslation()
  return (booking: ReceptionBookingDto) => {
    if (booking.status === 'held') return t('receptionBooking.panel.heldNote')
    if (booking.status === 'expired') return t('receptionBooking.panel.expiredNote')
    return booking.origin === 'imported_history' ? t('receptionBooking.panel.importedNote') : null
  }
}

// G-R19's panel below its header: the customer, when and where, the money, the actions and the history; in move mode
// only who, when and "Vyberte nový termín" (G-R20).
export const BookingPanelBody = ({
  booking,
  dialog,
  setDialog,
  reading,
  changed,
  moving,
  onMove,
  onCancelMove,
  onChanged,
  onAct,
}: PanelBodyProps) => {
  const { t, i18n } = useTranslation()
  const money = useMoney()
  const placeNote = usePlaceNote()
  const openCheckIn = useCheckInDialogStore((state) => state.open)
  const closeDialog = () => {
    setDialog(null)
  }
  const { customer, flags } = booking
  // The closure and hours banners ask for an action, so only a booking that still has one shows them.
  const live = actionable(booking)
  const ended = booking.actions.move.reason === 'ended' || booking.status === 'completed'
  const note = placeNote(booking)
  return (
    <>
      {changed && (
        <Notice tone="accent">
          <InfoIcon />
          <span>{t('receptionBooking.panel.changed')}</span>
        </Notice>
      )}
      {live && flags.closure && (
        <Notice tone="caution">
          <AlertIcon />
          <span>{t('receptionBooking.panel.closureBanner', { reason: flags.closure.reason })}</span>
        </Notice>
      )}
      {live && !flags.closure && flags.outsideHours && (
        <Notice tone="caution">
          <AlertIcon />
          <span>{t('receptionBooking.panel.outsideBanner')}</span>
        </Notice>
      )}
      <CustomerLink to={generatePath(CUSTOMER_ROUTE, { customerId: customer.id })}>
        <Avatar aria-hidden>{initials(customer.name)}</Avatar>
        <div className="grow">
          <Typography variant="subtitle1">{customer.name}</Typography>
          <Typography variant="caption" component="p" className="tnum">
            {customer.phoneE164 ? formatPhone(customer.phoneE164) : t('receptionCalendar.hover.noPhone')}
            {!customer.hasAccount && t('receptionCalendar.hover.noAccount')}
            {customer.creditMinor > 0 && t('receptionBooking.panel.credit', { amount: money(customer.creditMinor) })}
          </Typography>
        </div>
        <ChevronRightIcon />
      </CustomerLink>
      <Tight>
        <IconLine>
          <ClockIcon />
          <Typography variant="subtitle1" className="tnum">
            {formatBookingWhen(booking.date, booking.startMinute, booking.endMinute, i18n.language)}
          </Typography>
        </IconLine>
        <IconLine>
          <CourtIcon />
          <Typography variant="body1">
            {[
              booking.activity.name,
              booking.resource.name,
              t('receptionBooking.new.minutes', { count: booking.minutes }),
              ...(ended ? [t('receptionCalendar.legend.past').toLowerCase()] : []),
            ].join(' · ')}
          </Typography>
        </IconLine>
        {!moving && booking.siblings.length > 0 && <SiblingCourts siblings={booking.siblings} onOpen={onAct} />}
      </Tight>
      {moving ? (
        <MoveNote onCancel={onCancelMove} />
      ) : (
        <>
          <PanelMoney
            booking={booking}
            onReturnUses={
              live && !ended
                ? () => {
                    onAct()
                    setDialog('returnUses')
                  }
                : undefined
            }
          />
          <PanelPayments payments={booking.payments} />
          {note && (
            <Typography variant="caption" component="p">
              {note}
            </Typography>
          )}
          <PanelActions
            booking={booking}
            handlers={{
              checkIn: () => {
                onAct()
                openCheckIn(booking.id)
              },
              undoCheckIn: () => {
                onAct()
                setDialog('undoCheckIn')
              },
              takePayment: () => {
                onAct()
                setDialog('takePayment')
              },
              move: onMove,
              noShow: () => {
                onAct()
                setDialog('noShow')
              },
              cancel: () => {
                onAct()
                setDialog('cancel')
              },
            }}
          />
          <BookingHistory booking={booking} />
        </>
      )}
      <TakePaymentDialog
        query={dialog === 'takePayment' ? { bookingId: booking.id } : null}
        overdueMinor={booking.customerOtherDebtMinor}
        onClose={closeDialog}
      />
      <UndoCheckInDialog
        open={dialog === 'undoCheckIn'}
        bookingId={booking.id}
        expectedVersion={booking.version}
        subject={`${customer.name} · ${formatMinute(booking.startMinute)} ${booking.resource.name}`}
        onUndone={() => undefined}
        onChanged={onChanged}
        onClose={closeDialog}
      />
      <NoShowDialog
        open={dialog === 'noShow'}
        booking={booking}
        reading={reading}
        onChanged={onChanged}
        onClose={closeDialog}
      />
      <ReturnUsesDialog open={dialog === 'returnUses'} booking={booking} onClose={closeDialog} />
      <CancelDialog
        open={dialog === 'cancel'}
        booking={booking}
        reading={reading}
        onChanged={onChanged}
        onClose={closeDialog}
      />
    </>
  )
}
