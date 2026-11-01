import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useParams } from 'react-router'
import { useSnackbar } from 'notistack'
import { IconButton, Typography } from '@mui/material'

import { type MyBookingsGetQueryResult, useMyBookingsGet } from 'src/api/endpoints/my-bookings/my-bookings'
import { MY_BOOKINGS_ROUTE } from 'src/app/routes'
import { Button } from 'src/components/Button'
import { ErrorView } from 'src/components/ErrorView'
import { ChevronLeftIcon, DownloadIcon } from 'src/components/icons/icons'
import { LoadSwap } from 'src/components/motion/LoadSwap'
import { NotFoundView } from 'src/components/NotFoundView'
import { PageStack } from 'src/components/PageStack'
import { CardPaperButton } from 'src/components/PaperButton'
import { useOnlinePayment } from 'src/components/payment/useOnlinePayment'
import { PhoneAppBar } from 'src/components/PhoneAppBar'
import { QrCode } from 'src/components/QrCode'
import { QrCodeCard } from 'src/components/QrCodeCard'
import { StatusBadge } from 'src/components/StatusBadge'
import { apiErrorStatus, errorMessageKey } from 'src/utils/apiError'
import { downloadFile } from 'src/utils/downloadFile'

import { BookingDetailList } from './BookingDetailList'
import { BookingDetailSkeleton } from './BookingDetailSkeleton'
import {
  Actions,
  CancelButton,
  Columns,
  DetailsColumn,
  SideCard,
  TitleRow,
  TitleText,
  WholeOrderNote,
} from './BookingDetailView.styles'
import { BookingPolicyNote } from './BookingPolicyNote'
import { CancelSheet } from './CancelSheet'
import { payableOnline, statusBadge } from './myBookings.badges'
import { bookingCalendarPath } from './myBookings.queries'
import { PayOrderButton } from './PayOrderButton'
import { useBookingCopy } from './useBookingCopy'
import { usePayOrderFromCredit } from './usePayOrderFromCredit'

import type { UseQueryResult } from '@tanstack/react-query'

const CALENDAR_FILE = 'booking.ics'
// A made-up id is refused as malformed (400) or unknown (404): either way there is no such booking.
const NO_SUCH_BOOKING = [400, 404]

// screen-booking-detail: the court and when, the check-in code of an upcoming booking (the api sends none for any
// other), the details, the policy line, "Přidat do kalendáře" and "Zrušit rezervaci" (CancelSheet). Past bookings
// show no code and no actions (G25).
const BookingDetailContent = ({ detail }: { detail: UseQueryResult<MyBookingsGetQueryResult, unknown> }) => {
  const { t } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const copy = useBookingCopy()
  const { bookingId = '' } = useParams()
  const [sheet, setSheet] = useState({ open: false, key: 0 })
  const [downloading, setDownloading] = useState(false)
  const title = useRef<HTMLHeadingElement>(null)
  const payable = detail.data !== undefined && payableOnline(detail.data)
  const online = useOnlinePayment(payable)
  const credit = usePayOrderFromCredit(
    {
      id: bookingId,
      orderId: detail.data?.orderId ?? '',
      orderCreditDrawMinor: detail.data?.orderCreditDrawMinor ?? 0,
    },
    payable,
  )
  if (detail.isError)
    return NO_SUCH_BOOKING.includes(apiErrorStatus(detail.error) ?? 0) ? <NotFoundView /> : <ErrorView inline />
  if (!detail.data) return null

  const booking = detail.data
  const badge = statusBadge(booking.status)
  const back = (
    <IconButton component={Link} to={MY_BOOKINGS_ROUTE} aria-label={t('myBookings.detail.back')}>
      <ChevronLeftIcon />
    </IconButton>
  )
  const addToCalendar = async () => {
    setDownloading(true)
    try {
      await downloadFile(bookingCalendarPath(booking.id), CALENDAR_FILE)
    } catch (error) {
      enqueueSnackbar(t(errorMessageKey(error, 'common.error.retryLater')), { variant: 'error' })
    } finally {
      setDownloading(false)
    }
  }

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
          <Typography variant="h1" ref={title} tabIndex={-1}>
            {t('myBookings.booking', { activity: booking.activity.name, resource: booking.resource.name })}
          </Typography>
          <Typography variant="caption" component="p" className="tnum">
            {copy.when(booking.date, booking.startMinute, booking.endMinute)}
          </Typography>
        </TitleText>
        {badge && !booking.benefit && <StatusBadge tone={badge.tone}>{t(badge.key)}</StatusBadge>}
      </TitleRow>
      <Columns>
        <DetailsColumn>
          <BookingDetailList booking={booking} online={online} />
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
            <Actions>
              {credit.drawMinor > 0 && (
                <Button fullWidth loading={credit.spending} onClick={credit.payFromCredit}>
                  {t('wallet.debt.fromCredit', { amount: copy.money(credit.drawMinor) })}
                </Button>
              )}
              {payable && online && (
                <PayOrderButton
                  filled={credit.drawMinor === 0}
                  disabled={credit.spending}
                  orderId={booking.orderId}
                  label={t('payOnline.actionAmount', { price: copy.money(booking.orderPayableMinor) })}
                />
              )}
              {payable && booking.orderPayableMinor !== booking.payment.outstandingMinor && (
                <WholeOrderNote variant="caption" component="p">
                  {booking.siblings.length > 0
                    ? t('payOnline.wholeOrderWith', {
                        courts: copy.courts(booking.siblings.map((s) => s.resourceName)),
                      })
                    : t('payOnline.wholeOrder')}
                </WholeOrderNote>
              )}
              <CardPaperButton
                fullWidth
                startIcon={<DownloadIcon />}
                loading={downloading}
                onClick={() => void addToCalendar()}
              >
                {t('myBookings.detail.calendar')}
              </CardPaperButton>
              {booking.cancellation?.allowed && (
                <CancelButton
                  fullWidth
                  onClick={() => {
                    setSheet(({ key }) => ({ open: true, key: key + 1 }))
                    void detail.refetch()
                  }}
                >
                  {t('myBookings.detail.cancel')}
                </CancelButton>
              )}
            </Actions>
          </SideCard>
        )}
      </Columns>
      {sheet.key > 0 && (
        <CancelSheet
          key={sheet.key}
          booking={booking}
          readAt={detail.dataUpdatedAt}
          refreshing={detail.isFetching}
          open={sheet.open}
          onClose={() => {
            setSheet(({ key }) => ({ open: false, key }))
          }}
          onCancelled={() => {
            title.current?.focus()
          }}
        />
      )}
    </PageStack>
  )
}

export const BookingDetailView = () => {
  const { bookingId = '' } = useParams()
  const detail = useMyBookingsGet(bookingId)
  return (
    <LoadSwap loading={detail.isPending} skeleton={<BookingDetailSkeleton />}>
      <BookingDetailContent detail={detail} />
    </LoadSwap>
  )
}
