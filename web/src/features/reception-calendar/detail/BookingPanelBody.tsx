import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { generatePath } from 'react-router'
import { Typography } from '@mui/material'

import { CUSTOMER_ROUTE } from 'src/app/routes'
import { useMoney } from 'src/centre/useMoney'
import { Avatar } from 'src/components/Avatar'
import { UndoCheckInDialog } from 'src/components/check-in/UndoCheckInDialog'
import { AlertIcon, ChevronRightIcon, ClockIcon, CourtIcon, InfoIcon } from 'src/components/icons/icons'
import { Notice } from 'src/components/Notice'
import { formatBookingWhen } from 'src/utils/bookingFormat'
import { initials } from 'src/utils/initials'
import { formatMinute } from 'src/utils/localTime'
import { formatPhone } from 'src/utils/phone'

import { MoveNote } from '../move/MoveNote'
import { actionable } from './bookingActions'
import { BookingHistory } from './BookingHistory'
import { CustomerLink, IconLine, MoneyLine, Rule, Tight } from './BookingPanel.styles'
import { CancelDialog } from './CancelDialog'
import { useCheckInDialogStore } from './checkInDialog.store'
import { NoShowDialog } from './NoShowDialog'
import { PanelActions } from './PanelActions'
import { SiblingCourts } from './SiblingCourts'
import { usePanelCopy } from './usePanelCopy'

import type { BookingLineDto, ReceptionBookingDto } from 'src/api/model'

export type PanelBodyProps = {
  booking: ReceptionBookingDto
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

const FEE_KINDS = new Set<BookingLineDto['kind']>(['cancellation_fee', 'no_show_fee'])

// What the money block lists: an ended booking only its fee (G-R19), any other its current lines.
const shownLines = (booking: ReceptionBookingDto) => {
  const fees = booking.lines.filter((line) => FEE_KINDS.has(line.kind))
  return booking.status === 'cancelled' || booking.status === 'no_show' ? fees : booking.lines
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
  const copy = usePanelCopy()
  const placeNote = usePlaceNote()
  const [dialog, setDialog] = useState<'noShow' | 'cancel' | 'undoCheckIn' | null>(null)
  const openCheckIn = useCheckInDialogStore((state) => state.open)
  const closeDialog = () => {
    setDialog(null)
  }
  const { customer, flags, payment } = booking
  const lines = shownLines(booking)
  const imported = booking.origin === 'imported_history'
  // The closure and hours banners ask for an action, so only a booking that still has one shows them.
  const live = actionable(booking)
  const ended = booking.actions.move.reason === 'ended' || booking.status === 'completed'
  const caption = copy.moneyCaption(booking)
  const note = placeNote(booking)
  const lineLabel = (line: BookingLineDto) => {
    if (imported) return t('receptionBooking.panel.line.imported')
    if (line.kind === 'court_time') return t('receptionBooking.panel.line.court', { count: line.quantity })
    if (line.kind === 'cancellation_fee') return t('receptionBooking.panel.line.cancellationFee')
    if (line.kind === 'no_show_fee') return t('receptionBooking.panel.line.noShowFee')
    return line.label ?? ''
  }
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
          {lines.length > 0 && (
            <Tight>
              {lines.map((line) => (
                <MoneyLine key={`${line.kind}|${line.addOnId ?? ''}|${line.startsAt ?? ''}|${line.label ?? ''}`}>
                  <span className="muted">{lineLabel(line)}</span>
                  <span className="tnum">{money(line.amountMinor)}</span>
                </MoneyLine>
              ))}
              {!imported && (
                <>
                  <MoneyLine>
                    <span className="muted">{t('receptionBooking.panel.paid')}</span>
                    <span className="tnum">{money(payment.settledMinor)}</span>
                  </MoneyLine>
                  <Rule />
                  <MoneyLine>
                    <Typography variant="subtitle1" component="span">
                      {t('receptionBooking.panel.outstanding')}
                    </Typography>
                    <Typography variant="subtitle1" component="span" className="tnum">
                      {money(payment.outstandingMinor)}
                    </Typography>
                  </MoneyLine>
                </>
              )}
              {caption && (
                <Typography variant="caption" component="p">
                  {caption}
                </Typography>
              )}
            </Tight>
          )}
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
