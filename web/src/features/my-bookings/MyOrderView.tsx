import { useTranslation } from 'react-i18next'
import { Link, useParams } from 'react-router'
import { IconButton, Typography } from '@mui/material'

import { useMyOrdersGet } from 'src/api/endpoints/my-bookings/my-bookings'
import { MY_BOOKINGS_ROUTE } from 'src/app/routes'
import { Button } from 'src/components/Button'
import { ErrorView } from 'src/components/ErrorView'
import { ChevronLeftIcon, DownloadIcon } from 'src/components/icons/icons'
import { ListSurface } from 'src/components/ListSurface.styles'
import { LoadSwap } from 'src/components/motion/LoadSwap'
import { NotFoundView } from 'src/components/NotFoundView'
import { PageStack } from 'src/components/PageStack'
import { CardPaperButton } from 'src/components/PaperButton'
import { useOnlinePayment } from 'src/components/payment/useOnlinePayment'
import { PhoneAppBar } from 'src/components/PhoneAppBar'
import { apiErrorStatus } from 'src/utils/apiError'

import { BadgeList } from './BadgeList'
import {
  Actions,
  Columns,
  DetailRow,
  DetailsColumn,
  Label,
  SideCard,
  TitleRow,
  TitleText,
  Value,
} from './BookingDetailView.styles'
import { CancelledOrderCard } from './CancelledOrderCard'
import { payableOnline, paymentBadge } from './myBookings.badges'
import { orderCalendarPath } from './myBookings.queries'
import { orderStateBadges, paymentBeyondNoShows, sharedWhen } from './myOrder.badges'
import { MyOrderSkeleton } from './MyOrderSkeleton'
import { OrderCourtSection } from './OrderCourtSection'
import { PayOrderButton } from './PayOrderButton'
import { useBookingCopy } from './useBookingCopy'
import { useCalendarDownload } from './useCalendarDownload'
import { usePayOrderFromCredit } from './usePayOrderFromCredit'

import type { UseQueryResult } from '@tanstack/react-query'
import type { MyOrderDto } from 'src/api/model'

const CALENDAR_FILE = 'order.ics'
// A made-up id is refused as malformed (400) or unknown (404): either way there is no such order.
const NO_SUCH_ORDER = [400, 404]

// screen-booking-order (G44): the order's courts, total, payment and calendar, then every court with its own state, code
// and cancel, since the cancellation rules are per booking.
const MyOrderContent = ({ order }: { order: UseQueryResult<MyOrderDto, unknown> }) => {
  const { t } = useTranslation()
  const copy = useBookingCopy()
  const { downloading, addToCalendar } = useCalendarDownload(
    orderCalendarPath(order.data?.orderId ?? ''),
    CALENDAR_FILE,
  )
  const courts = order.data?.bookings ?? []
  const payer = courts.find((booking) => payableOnline(booking))
  const online = useOnlinePayment(payer !== undefined)
  const credit = usePayOrderFromCredit(
    {
      id: payer?.id ?? '',
      orderId: order.data?.orderId ?? '',
      orderCreditDrawMinor: payer?.orderCreditDrawMinor ?? 0,
    },
    payer !== undefined,
  )
  if (order.isError)
    return NO_SUCH_ORDER.includes(apiErrorStatus(order.error) ?? 0) ? <NotFoundView /> : <ErrorView inline />
  const [first] = courts
  if (!order.data || !first) return null

  const { orderId, totalMinor, benefit } = order.data
  const { feeOnly, payment } = paymentBeyondNoShows(order.data, copy.now)
  const { sameDay, sameTime } = sharedWhen(courts)
  const activity = [...new Set(courts.map((court) => court.activity.name))].join(', ')
  const upcoming = courts.some((court) => court.qrToken)
  const allCancelled = courts.every((court) => court.status === 'cancelled')
  const back = (
    <IconButton component={Link} to={MY_BOOKINGS_ROUTE} aria-label={t('myBookings.detail.back')}>
      <ChevronLeftIcon />
    </IconButton>
  )

  return (
    <PageStack>
      <PhoneAppBar>
        {back}
        <Typography variant="h1" component="p">
          {t('myBookings.detail.title')}
        </Typography>
      </PhoneAppBar>
      <TitleRow>
        {back}
        <TitleText>
          <Typography variant="h1">
            {t('myBookings.booking', { activity, resource: copy.courts(courts.map((court) => court.resource.name)) })}
          </Typography>
          {sameDay && (
            <Typography variant="caption" component="p" className="tnum">
              {sameTime ? copy.when(first.date, first.startMinute, first.endMinute) : copy.day(first.date)}
            </Typography>
          )}
        </TitleText>
        <BadgeList badges={orderStateBadges(courts, copy.now)} />
      </TitleRow>
      <Columns>
        <DetailsColumn>
          {totalMinor > 0 && (
            <ListSurface>
              <DetailRow>
                <Label>{t('myBookings.order.totalLabel')}</Label>
                <Value>{copy.money(totalMinor)}</Value>
              </DetailRow>
              {!benefit && !feeOnly && (
                <DetailRow>
                  <Label>{t('myBookings.detail.payment')}</Label>
                  <BadgeList badges={[paymentBadge({ payment })]} />
                </DetailRow>
              )}
            </ListSurface>
          )}
          {allCancelled && <CancelledOrderCard courts={courts} />}
        </DetailsColumn>
        {upcoming && (
          <SideCard>
            <Actions>
              {credit.drawMinor > 0 && (
                <Button fullWidth loading={credit.spending} onClick={credit.payFromCredit}>
                  {t('wallet.debt.fromCredit', { amount: copy.money(credit.drawMinor) })}
                </Button>
              )}
              {payer && online && (
                <PayOrderButton
                  filled={credit.drawMinor === 0}
                  disabled={credit.spending}
                  orderId={orderId}
                  label={t('payOnline.actionAmount', { price: copy.money(payer.orderPayableMinor) })}
                />
              )}
              <CardPaperButton
                fullWidth
                startIcon={<DownloadIcon />}
                loading={downloading}
                onClick={() => void addToCalendar()}
              >
                {t('myBookings.detail.calendar')}
              </CardPaperButton>
            </Actions>
          </SideCard>
        )}
      </Columns>
      {!allCancelled &&
        courts.map((court) => (
          <OrderCourtSection
            key={court.id}
            booking={court}
            online={online}
            readAt={order.dataUpdatedAt}
            refreshing={order.isFetching}
            onCancelOpen={() => void order.refetch()}
          />
        ))}
    </PageStack>
  )
}

export const MyOrderView = () => {
  const { orderId = '' } = useParams()
  const order = useMyOrdersGet(orderId)
  return (
    <LoadSwap loading={order.isPending} skeleton={<MyOrderSkeleton />}>
      <MyOrderContent order={order} />
    </LoadSwap>
  )
}
