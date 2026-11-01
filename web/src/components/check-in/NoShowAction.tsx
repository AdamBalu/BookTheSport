import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Skeleton, Typography } from '@mui/material'

import { useReceptionBookingsGet } from 'src/api/endpoints/reception-bookings/reception-bookings'
import { NoShowDialog } from 'src/components/booking-fees/NoShowDialog'
import { usePanelCopy } from 'src/components/booking-fees/usePanelCopy'
import { ChevronRightIcon, LockIcon } from 'src/components/icons/icons'
import { ListRow, ListRowButton, ListSurface } from 'src/components/ListSurface.styles'
import { LateSkeleton } from 'src/components/motion/LateSkeleton'
import { useSkeletonHold } from 'src/components/motion/useSkeletonHold'

import { ActionText } from './CheckInPanel.styles'
import { useCheckInRefresh } from './useCheckInRefresh'

import type { CheckInLookup } from './useCheckInLookup'
import type { CheckInViewDto } from 'src/api/model'

type NoShowActionProps = { view: CheckInViewDto; lookup: CheckInLookup }

// G-B12: the calendar's no-show action under "Odbavit" for a booking that ended with its cards unverified. Nothing marks
// it by itself.
export const NoShowAction = ({ view, lookup }: NoShowActionProps) => {
  const { t } = useTranslation()
  const copy = usePanelCopy()
  const refresh = useCheckInRefresh()
  const [open, setOpen] = useState(false)
  const { data: booking } = useReceptionBookingsGet(view.bookingId)
  const holding = useSkeletonHold(!booking)
  if (holding || !booking)
    return (
      <LateSkeleton>
        <ListSurface aria-hidden>
          <ListRow>
            <ActionText>
              <Skeleton variant="text" />
              <Skeleton variant="text" />
            </ActionText>
          </ListRow>
        </ListSurface>
      </LateSkeleton>
    )
  const { noShow } = booking.actions
  const text = (
    <ActionText>
      <Typography variant="subtitle1" component="span">
        {t('receptionBooking.noShow.title')}
      </Typography>
      <Typography variant="caption" component="span">
        {copy.noShowCaption(booking)}
      </Typography>
    </ActionText>
  )
  return (
    <>
      <ListSurface>
        {noShow.allowed ? (
          <ListRowButton
            onClick={() => {
              setOpen(true)
            }}
          >
            {text}
            <ChevronRightIcon />
          </ListRowButton>
        ) : (
          <ListRow aria-disabled>
            {text}
            <LockIcon color="disabled" />
          </ListRow>
        )}
      </ListSurface>
      <NoShowDialog
        open={open}
        booking={booking}
        reading={false}
        onWritten={() => {
          refresh([view.bookingId], view.customer.id)
          lookup.reload({ bookingId: view.bookingId }, { note: null })
        }}
        onChanged={() => {
          lookup.reload({ bookingId: view.bookingId }, { note: 'changed' })
        }}
        onClose={() => {
          setOpen(false)
        }}
      />
    </>
  )
}
