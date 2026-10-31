import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useParams } from 'react-router'
import { useSnackbar } from 'notistack'
import { Button, Typography } from '@mui/material'

import { useMyOrdersGet } from 'src/api/endpoints/my-bookings/my-bookings'
import { MY_BOOKINGS_ROUTE } from 'src/app/routes'
import { useMe } from 'src/auth/useMe'
import { useMoney } from 'src/centre/useMoney'
import { ErrorView } from 'src/components/ErrorView'
import { Grid2 } from 'src/components/Grid2'
import { CalendarIcon, CashIcon, CheckIcon, CourtIcon, DownloadIcon, TagIcon } from 'src/components/icons/icons'
import { ListRow } from 'src/components/ListSurface.styles'
import { NotFoundView } from 'src/components/NotFoundView'
import { PageStack } from 'src/components/PageStack'
import { CardPaperButton } from 'src/components/PaperButton'
import { QrCode } from 'src/components/QrCode'
import { QrCodeCard } from 'src/components/QrCodeCard'
import { StatusBadge } from 'src/components/StatusBadge'
import { apiErrorStatus, errorMessageKey } from 'src/utils/apiError'
import { formatBookingDay, formatBookingWhen } from 'src/utils/bookingFormat'
import { downloadFile } from 'src/utils/downloadFile'
import { formatMinute } from 'src/utils/localTime'

import { orderCalendarPath } from './checkout.queries'
import { MainColumn } from './CheckoutView.styles'
import { ConfirmedSkeleton } from './ConfirmedSkeleton'
import { ActionStack, Body, CourtCodeCard, DetailList, DetailText, Hero, Narrow, OkBadge } from './ConfirmedView.styles'

const CALENDAR_FILE = 'booking.ics'
const NOT_FOUND = 404

// screen-booking-confirmed (G18; several courts G41): one check-in code per court, what and when, the payment at the
// desk, "Přidat do kalendáře" (one .ics for the order) and "Moje rezervace". The confirmation's answer seeds
// `GET /me/orders/:orderId`. "Potvrzení posíláme na …", not "poslali": the worker sends within a minute (D3).
// G-B8: with cards, the use and what is left replace the payment row, summed over the order.
export const ConfirmedView = () => {
  const { t, i18n } = useTranslation()
  const money = useMoney()
  const { enqueueSnackbar } = useSnackbar()
  const { orderId = '' } = useParams()
  const order = useMyOrdersGet(orderId)
  const email = useMe().data?.profile?.email
  const [downloading, setDownloading] = useState(false)
  if (order.isError) return apiErrorStatus(order.error) === NOT_FOUND ? <NotFoundView /> : <ErrorView />
  const [first] = order.data?.bookings ?? []
  if (!order.data || !first) return <ConfirmedSkeleton />

  const { bookings, payment, benefit } = order.data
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

  const shared = bookings.every(
    (booking) => booking.startMinute === first.startMinute && booking.endMinute === first.endMinute,
  )
  const when = shared
    ? formatBookingWhen(first.date, first.startMinute, first.endMinute, i18n.language)
    : formatBookingDay(first.date, i18n.language)
  const paymentRow = benefit ? (
    <>
      <ListRow>
        <TagIcon />
        <DetailText>
          {t('checkout.confirmed.benefit', { name: benefit.providerName, count: benefit.cardsDeclared })}
        </DetailText>
      </ListRow>
      {benefit.remainderMinor > 0 && (
        <ListRow>
          <CashIcon />
          <DetailText>{t('checkout.confirmed.remainder')}</DetailText>
          <StatusBadge tone="pending">{money(benefit.remainderMinor)}</StatusBadge>
        </ListRow>
      )}
    </>
  ) : (
    <ListRow>
      <CashIcon />
      <DetailText>{t('checkout.confirmed.payment')}</DetailText>
      <StatusBadge tone={paid ? 'accent' : 'pending'}>
        {t(paid ? 'checkout.confirmed.paid' : 'checkout.confirmed.payAtDesk', {
          price: money(paid ? payment.settledMinor : payment.outstandingMinor),
        })}
      </StatusBadge>
    </ListRow>
  )
  const actions = (
    <ActionStack>
      <CardPaperButton startIcon={<DownloadIcon />} loading={downloading} onClick={() => void addToCalendar()}>
        {t('checkout.confirmed.calendar')}
      </CardPaperButton>
      <Button variant="text" component={Link} to={MY_BOOKINGS_ROUTE}>
        {t('checkout.confirmed.myBookings')}
      </Button>
    </ActionStack>
  )

  return (
    <PageStack>
      <Hero>
        <OkBadge aria-hidden>
          <CheckIcon />
        </OkBadge>
        <Typography variant="h1">{t('checkout.confirmed.title')}</Typography>
        {order.data.emailQueued && email && (
          <Typography variant="caption" component="p">
            {t('checkout.confirmed.emailQueued', { email })}
          </Typography>
        )}
        {several && (
          <>
            <Typography variant="h2" component="p">
              {t('checkout.booking', {
                activity: first.activity.name,
                resource: t('checkout.courtCount', { count: bookings.length }),
              })}
            </Typography>
            <Typography variant="caption" component="p">
              {when}
            </Typography>
          </>
        )}
      </Hero>
      {several ? (
        <Narrow>
          <Grid2 stackOnPhone>
            {bookings.map(
              (booking) =>
                booking.qrToken && (
                  <CourtCodeCard key={booking.id}>
                    <Typography variant="h2" component="h2">
                      {shared
                        ? booking.resource.name
                        : t('checkout.courtRow', {
                            resource: booking.resource.name,
                            from: formatMinute(booking.startMinute),
                            to: formatMinute(booking.endMinute),
                          })}
                    </Typography>
                    <QrCode value={booking.qrToken} />
                  </CourtCodeCard>
                ),
            )}
          </Grid2>
          <Typography variant="caption" component="p" align="center">
            {t('checkout.confirmed.eachCode')}
          </Typography>
          <Body several>
            <MainColumn>
              <DetailList>{paymentRow}</DetailList>
              {actions}
            </MainColumn>
          </Body>
        </Narrow>
      ) : (
        <Body several={false}>
          {first.qrToken && (
            <QrCodeCard>
              <QrCode value={first.qrToken} />
              <Typography variant="caption" component="p">
                {t('checkout.confirmed.showCode')}
              </Typography>
            </QrCodeCard>
          )}
          <MainColumn>
            <DetailList>
              <ListRow>
                <CourtIcon />
                <DetailText>
                  {t('checkout.booking', { activity: first.activity.name, resource: first.resource.name })}
                </DetailText>
              </ListRow>
              <ListRow>
                <CalendarIcon />
                <DetailText>{when}</DetailText>
              </ListRow>
              {paymentRow}
            </DetailList>
            {actions}
          </MainColumn>
        </Body>
      )}
    </PageStack>
  )
}
