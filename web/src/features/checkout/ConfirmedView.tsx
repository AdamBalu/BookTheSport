import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useParams } from 'react-router'
import { useSnackbar } from 'notistack'
import { Button, Typography } from '@mui/material'
import { useQuery } from '@tanstack/react-query'

import { MY_BOOKINGS_ROUTE } from 'src/app/routes'
import { useMoney } from 'src/centre/useMoney'
import { ErrorView } from 'src/components/ErrorView'
import { CalendarIcon, CashIcon, CheckIcon, CourtIcon, DownloadIcon } from 'src/components/icons/icons'
import { ListRow } from 'src/components/ListSurface.styles'
import { NotFoundView } from 'src/components/NotFoundView'
import { PageStack } from 'src/components/PageStack'
import { CardPaperButton } from 'src/components/PaperButton'
import { QrCode } from 'src/components/QrCode'
import { QrCodeCard } from 'src/components/QrCodeCard'
import { StatusBadge } from 'src/components/StatusBadge'
import { apiErrorStatus, errorMessageKey } from 'src/utils/apiError'
import { formatBookingWhen } from 'src/utils/bookingFormat'
import { downloadFile } from 'src/utils/downloadFile'

import { MainColumn } from './CheckoutView.styles'
import { ConfirmedSkeleton } from './ConfirmedSkeleton'
import { ActionStack, Body, Codes, DetailList, DetailText, Hero, OkBadge } from './ConfirmedView.styles'
import { getMyOrdersGetQueryKey, myOrdersGet, orderCalendarPath } from './orders.api'

const CALENDAR_FILE = 'booking.ics'
const NOT_FOUND = 404

// screen-booking-confirmed (G18; several courts G41): one check-in code per court, what and when, the payment at the
// desk, "Přidat do kalendáře" (one .ics for the order) and "Moje rezervace". The confirmation's answer seeds
// `GET /me/orders/:orderId`. No "Potvrzení jsme poslali na …" while e-mail is not sent (orchestrator, over D8).
export const ConfirmedView = () => {
  const { t, i18n } = useTranslation()
  const money = useMoney()
  const { enqueueSnackbar } = useSnackbar()
  const { orderId = '' } = useParams()
  const order = useQuery({
    queryKey: getMyOrdersGetQueryKey(orderId),
    queryFn: ({ signal }) => myOrdersGet(orderId, signal),
  })
  const [downloading, setDownloading] = useState(false)
  if (order.isError) return apiErrorStatus(order.error) === NOT_FOUND ? <NotFoundView /> : <ErrorView />
  const [first] = order.data?.bookings ?? []
  if (!order.data || !first) return <ConfirmedSkeleton />

  const { bookings, payment } = order.data
  const several = bookings.length > 1
  const addToCalendar = async () => {
    setDownloading(true)
    try {
      await downloadFile(orderCalendarPath(orderId), CALENDAR_FILE)
    } catch (error) {
      enqueueSnackbar(t(errorMessageKey(error, 'common.error.retryLater')), { variant: 'error' })
    } finally {
      setDownloading(false)
    }
  }
  const paid = payment.state === 'paid'

  return (
    <PageStack>
      <Hero>
        <OkBadge aria-hidden>
          <CheckIcon />
        </OkBadge>
        <Typography variant="h1">{t('checkout.confirmed.title')}</Typography>
      </Hero>
      <Body several={several}>
        <Codes>
          {bookings.map(
            (booking) =>
              booking.qrToken && (
                <QrCodeCard key={booking.id}>
                  {several && (
                    <Typography variant="subtitle1" component="h2">
                      {booking.resource.name}
                    </Typography>
                  )}
                  <QrCode value={booking.qrToken} />
                  {!several && (
                    <Typography variant="caption" component="p">
                      {t('checkout.confirmed.showCode')}
                    </Typography>
                  )}
                </QrCodeCard>
              ),
          )}
        </Codes>
        <MainColumn>
          {several && (
            <Typography variant="caption" component="p" align="center">
              {t('checkout.confirmed.eachCode')}
            </Typography>
          )}
          <DetailList>
            <ListRow>
              <CourtIcon />
              <DetailText>
                {t('checkout.booking', {
                  activity: first.activity.name,
                  resource: several ? t('checkout.courtCount', { count: bookings.length }) : first.resource.name,
                })}
              </DetailText>
            </ListRow>
            <ListRow>
              <CalendarIcon />
              <DetailText>
                {formatBookingWhen(first.date, first.startMinute, first.endMinute, i18n.language)}
              </DetailText>
            </ListRow>
            <ListRow>
              <CashIcon />
              <DetailText>{t('checkout.confirmed.payment')}</DetailText>
              <StatusBadge tone={paid ? 'accent' : 'pending'}>
                {t(paid ? 'checkout.confirmed.paid' : 'checkout.confirmed.payAtDesk', {
                  price: money(paid ? payment.settledMinor : payment.outstandingMinor),
                })}
              </StatusBadge>
            </ListRow>
          </DetailList>
          <ActionStack>
            <CardPaperButton startIcon={<DownloadIcon />} loading={downloading} onClick={() => void addToCalendar()}>
              {t('checkout.confirmed.calendar')}
            </CardPaperButton>
            <Button variant="text" component={Link} to={MY_BOOKINGS_ROUTE}>
              {t('checkout.confirmed.myBookings')}
            </Button>
          </ActionStack>
        </MainColumn>
      </Body>
    </PageStack>
  )
}
