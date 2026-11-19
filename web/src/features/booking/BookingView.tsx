import { useTranslation } from 'react-i18next'
import { useAuth } from 'react-oidc-context'
import { Navigate, useParams } from 'react-router'
import { Typography } from '@mui/material'

import { useBookingAvailabilityGetActivities } from 'src/api/endpoints/booking-availability/booking-availability'
import { usePublicSiteGet } from 'src/api/endpoints/site/site'
import { CentreLogo } from 'src/components/CentreLogo'
import { EmptyBlock } from 'src/components/EmptyBlock'
import { ErrorView } from 'src/components/ErrorView'
import { CalendarIcon, PhoneIcon } from 'src/components/icons/icons'
import { LoadSwap } from 'src/components/motion/LoadSwap'
import { NotFoundView } from 'src/components/NotFoundView'
import { PaperButton } from 'src/components/PaperButton'
import { PhoneAppBar } from 'src/components/PhoneAppBar'
import { pickerPath } from 'src/utils/bookingPaths'
import { telHref } from 'src/utils/contactLinks'

import { lastActivity } from './booking.storage'
import { BookingPicker } from './BookingPicker'
import { PickerSkeleton } from './BookingSkeletons'
import { BarSignIn, PanelCard } from './BookingView.styles'

// BOOK_ROUTE: /book opens the last activity of this device, else the first; /book/:activityId the picker. A centre
// with nothing bookable online shows G10's empty state with the way to the front desk. An id that names no activity
// offered here is not found, never another activity's picker (breaker C4).
export const BookingView = () => {
  const { t } = useTranslation()
  const auth = useAuth()
  const { activityId } = useParams()
  const activities = useBookingAvailabilityGetActivities()
  const site = usePublicSiteGet()
  const guest = !auth.isLoading && !auth.isAuthenticated
  const bar = (
    <PhoneAppBar>
      <CentreLogo />
      {guest && <BarSignIn />}
    </PhoneAppBar>
  )

  if (activities.isError) return <ErrorView inline />
  const list = activities.data ?? []
  const activity = list.find(({ id }) => id === activityId)
  if (!activity && activities.data) {
    if (activityId !== undefined) return <NotFoundView />
    const fallback = list.find(({ id }) => id === lastActivity()) ?? list[0]
    if (fallback) return <Navigate to={pickerPath(fallback.id)} replace />
    const phone = site.data?.contactPhone
    return (
      <>
        {bar}
        <Typography variant="h1">{t('booking.title')}</Typography>
        <PanelCard>
          <EmptyBlock>
            <CalendarIcon />
            <Typography variant="subtitle1">{t('booking.empty')}</Typography>
            {phone && (
              <PaperButton startIcon={<PhoneIcon />} href={telHref(phone)}>
                {t('booking.contact')}
              </PaperButton>
            )}
          </EmptyBlock>
        </PanelCard>
      </>
    )
  }
  return (
    <>
      {bar}
      <LoadSwap loading={activities.isPending} skeleton={<PickerSkeleton />}>
        {activity && <BookingPicker key={activity.id} activity={activity} activities={list} />}
      </LoadSwap>
    </>
  )
}
