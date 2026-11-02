import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { useSnackbar } from 'notistack'
import { Typography, useMediaQuery } from '@mui/material'

import { reducedMotionQuery } from 'src/app/motion'
import { MY_BOOKINGS_ROUTE } from 'src/app/routes'
import { useMe } from 'src/auth/useMe'
import { useCentreModules } from 'src/centre/useCentre'
import { useMoney } from 'src/centre/useMoney'
import { Button } from 'src/components/Button'
import { Grid2 } from 'src/components/Grid2'
import { CalendarIcon, CashIcon, CourtIcon, DownloadIcon, TagIcon } from 'src/components/icons/icons'
import { ListRow } from 'src/components/ListSurface.styles'
import { CardPaperButton } from 'src/components/PaperButton'
import { QrCode } from 'src/components/QrCode'
import { QrCodeCard } from 'src/components/QrCodeCard'
import { StatusBadge } from 'src/components/StatusBadge'
import { SuccessMark } from 'src/components/success-moment/SuccessMark'
import { useSuccessMoment } from 'src/components/success-moment/useSuccessMoment'
import { errorMessageKey } from 'src/utils/apiError'
import { formatBookingDay, formatBookingWhen } from 'src/utils/bookingFormat'
import { downloadFile } from 'src/utils/downloadFile'
import { formatMinute } from 'src/utils/localTime'

import {
  ActionStack,
  Body,
  ConfirmationColumn,
  ConfirmationPage,
  CourtCodeCard,
  DetailList,
  DetailText,
  Hero,
  Narrow,
} from './OrderConfirmation.styles'

import type { MyBookingDto, MyOrderDto } from 'src/api/model'

const CALENDAR_FILE = 'booking.ics'

// GET /me/orders/:orderId/calendar.ics (§18.3), saved with the bearer as T9's per-booking file is.
const orderCalendarPath = (orderId: string) => `/me/orders/${orderId}/calendar.ics`

type OrderConfirmationProps = {
  order: MyOrderDto
  first: MyBookingDto
  title: string
  paymentLabel: string
  // When this order became confirmed, as far as the page knows; null plays no moment.
  confirmedAt: string | null
}

// screen-booking-confirmed (G18; several courts G41): one check-in code per court, what and when, the payment, "Přidat
// do kalendáře" (one .ics for the order) and "Moje rezervace". "Potvrzení posíláme na …", not "poslali": the worker
// sends within a minute (D3). G-B8: with cards, the use and what is left replace the payment row, summed over the
// order. The return page (G-P2) shows the same composition with its own title. The mark and the page's arrival celebrate
// only an order that really stands, once (design language 5.2.1).
export const OrderConfirmation = ({ order, first, title, paymentLabel, confirmedAt }: OrderConfirmationProps) => {
  const { t, i18n } = useTranslation()
  const money = useMoney()
  const { enqueueSnackbar } = useSnackbar()
  const email = useMe().data?.profile?.email
  const { reservations } = useCentreModules()
  const [downloading, setDownloading] = useState(false)
  const { bookings, payment, benefit } = order
  const several = bookings.length > 1
  const standing = bookings.every(({ status }) => status === 'confirmed_paid' || status === 'confirmed_unpaid')
  const play = useSuccessMoment(order.orderId, standing ? confirmedAt : null)
  const reduced = useMediaQuery(reducedMotionQuery, { noSsr: true })
  const addToCalendar = async () => {
    setDownloading(true)
    try {
      await downloadFile(orderCalendarPath(order.orderId), CALENDAR_FILE)
    } catch (error) {
      enqueueSnackbar(t(errorMessageKey(error, 'common.error.retryLater')), { variant: 'error' })
    } finally {
      setDownloading(false)
    }
  }
  const paid = payment.state === 'paid'
  // What the cards leave may already be paid online (BEN-2): the money says what the desk still wants.
  const remainderPaid = benefit !== null && benefit.remainderMinor > 0 && payment.settledMinor >= benefit.remainderMinor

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
          <DetailText>{remainderPaid ? paymentLabel : t('checkout.confirmed.remainder')}</DetailText>
          <StatusBadge tone={remainderPaid ? 'accent' : 'pending'}>
            {remainderPaid
              ? t('checkout.confirmed.paid', { price: money(benefit.remainderMinor) })
              : money(benefit.remainderMinor)}
          </StatusBadge>
        </ListRow>
      )}
    </>
  ) : (
    <ListRow>
      <CashIcon />
      <DetailText>{paymentLabel}</DetailText>
      <StatusBadge tone={paid ? 'accent' : 'pending'}>
        {t(paid ? 'checkout.confirmed.paid' : 'checkout.confirmed.payAtDesk', {
          price: money(paid ? payment.settledMinor : payment.outstandingMinor),
        })}
      </StatusBadge>
    </ListRow>
  )
  const actions = (
    <>
      <ActionStack data-arrive="actions">
        <CardPaperButton startIcon={<DownloadIcon />} loading={downloading} onClick={() => void addToCalendar()}>
          {t('checkout.confirmed.calendar')}
        </CardPaperButton>
        {reservations && (
          <Button variant="text" component={Link} to={MY_BOOKINGS_ROUTE}>
            {t('checkout.confirmed.myBookings')}
          </Button>
        )}
      </ActionStack>
    </>
  )

  return (
    <ConfirmationPage play={play}>
      <Hero still={play || reduced}>
        <SuccessMark play={play} compact testId="order-mark" />
        <Typography variant="h1" data-arrive="title">
          {title}
        </Typography>
        {order.emailQueued && email && (
          <Typography variant="caption" component="p" data-arrive="title">
            {t('checkout.confirmed.emailQueued', { email })}
          </Typography>
        )}
        {several && (
          <>
            <Typography variant="h2" component="p" data-arrive="title">
              {t('checkout.booking', {
                activity: first.activity.name,
                resource: t('checkout.courtCount', { count: bookings.length }),
              })}
            </Typography>
            <Typography variant="caption" component="p" data-arrive="title">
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
                  <CourtCodeCard key={booking.id} data-arrive="code">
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
          <Typography variant="caption" component="p" align="center" data-arrive="code">
            {t('checkout.confirmed.eachCode')}
          </Typography>
          <Body several data-arrive="surface">
            <ConfirmationColumn>
              <DetailList data-arrive="details">{paymentRow}</DetailList>
              {actions}
            </ConfirmationColumn>
          </Body>
        </Narrow>
      ) : (
        <Body several={false} data-arrive="surface">
          {first.qrToken && (
            <QrCodeCard data-arrive="code">
              <QrCode value={first.qrToken} />
              <Typography variant="caption" component="p">
                {t('checkout.confirmed.showCode')}
              </Typography>
            </QrCodeCard>
          )}
          <ConfirmationColumn>
            <DetailList data-arrive="details">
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
          </ConfirmationColumn>
        </Body>
      )}
    </ConfirmationPage>
  )
}
