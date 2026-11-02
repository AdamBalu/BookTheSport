import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { QrCode } from 'src/components/QrCode'
import { QrCodeCard } from 'src/components/QrCodeCard'

import { BadgeList } from './BadgeList'
import { BookingDetailList } from './BookingDetailList'
import {
  Actions,
  CancelButton,
  Columns,
  CourtBlock,
  CourtHeading,
  DetailsColumn,
  SideCard,
} from './BookingDetailView.styles'
import { BookingPolicyNote } from './BookingPolicyNote'
import { CancelSheet } from './CancelSheet'
import { courtBadge } from './myOrder.badges'
import { useBookingCopy } from './useBookingCopy'

import type { MyBookingDto } from 'src/api/model'

type OrderCourtSectionProps = {
  booking: MyBookingDto
  online: boolean
  readAt: number
  refreshing: boolean
  onCancelOpen: () => void
}

// One court of screen-booking-order (G44): its own state, details, policy line, check-in code and cancel.
export const OrderCourtSection = ({ booking, online, readAt, refreshing, onCancelOpen }: OrderCourtSectionProps) => {
  const { t } = useTranslation()
  const copy = useBookingCopy()
  const headingId = useId()
  const heading = useRef<HTMLHeadingElement>(null)
  const [sheet, setSheet] = useState({ open: false, key: 0 })
  const badge = booking.benefit ? null : courtBadge(booking, copy.now)
  return (
    <CourtBlock aria-labelledby={headingId}>
      <CourtHeading>
        <div>
          <Typography id={headingId} variant="h2" ref={heading} tabIndex={-1}>
            {booking.resource.name}
          </Typography>
          <Typography variant="caption" component="p" className="tnum">
            {copy.when(booking.date, booking.startMinute, booking.endMinute)}
          </Typography>
        </div>
        {badge && <BadgeList badges={[badge]} />}
      </CourtHeading>
      <Columns>
        <DetailsColumn>
          <BookingDetailList booking={booking} online={online} together={false} />
          <BookingPolicyNote booking={booking} />
        </DetailsColumn>
        {booking.qrToken && (
          <SideCard>
            <QrCodeCard>
              <QrCode value={booking.qrToken} />
              <Typography variant="caption" component="p">
                {t('myBookings.detail.showCode')}
              </Typography>
            </QrCodeCard>
            {booking.cancellation?.allowed && (
              <Actions>
                <CancelButton
                  fullWidth
                  onClick={() => {
                    setSheet(({ key }) => ({ open: true, key: key + 1 }))
                    onCancelOpen()
                  }}
                >
                  {t('myBookings.detail.cancel')}
                </CancelButton>
              </Actions>
            )}
          </SideCard>
        )}
      </Columns>
      {sheet.key > 0 && (
        <CancelSheet
          key={sheet.key}
          booking={booking}
          readAt={readAt}
          refreshing={refreshing}
          open={sheet.open}
          onClose={() => {
            setSheet(({ key }) => ({ open: false, key }))
          }}
          onCancelled={() => {
            heading.current?.focus()
          }}
        />
      )}
    </CourtBlock>
  )
}
