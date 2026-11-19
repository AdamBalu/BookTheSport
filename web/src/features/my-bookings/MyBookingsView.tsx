import { useTranslation } from 'react-i18next'
import { Link, useSearchParams } from 'react-router'
import { Card, Typography } from '@mui/material'

import { BOOK_ROUTE } from 'src/app/routes'
import { Button } from 'src/components/Button'
import { EmptyBlock } from 'src/components/EmptyBlock'
import { ErrorView } from 'src/components/ErrorView'
import { BookingsIcon } from 'src/components/icons/icons'
import { LoadSwap } from 'src/components/motion/LoadSwap'
import { useOnlinePayment } from 'src/components/payment/useOnlinePayment'
import { SegmentedControl } from 'src/components/SegmentedControl'

import { BookingCard } from './BookingCard'
import { payableOnline } from './myBookings.badges'
import { useMyOrderPages } from './myBookings.queries'
import { MyBookingsSkeleton } from './MyBookingsSkeleton'
import { Cards, Header, MoreRow } from './MyBookingsView.styles'
import { OrderCard } from './OrderCard'

import type { MyBookingsScope } from 'src/api/model'

const SCOPE_PARAM = 'scope'

// screen-account-bookings: Nadcházející / Proběhlé (kept in the URL, so Zpět from a booking returns to the same
// list), a card per order, "Načíst další" (G20), the empty lists (G19) and the loading cards.
export const MyBookingsView = () => {
  const { t } = useTranslation()
  const [params, setParams] = useSearchParams()
  const scope: MyBookingsScope = params.get(SCOPE_PARAM) === 'past' ? 'past' : 'upcoming'
  const pages = useMyOrderPages(scope)
  // An order that moved between two page reads (a new one before it) comes back on the next page too.
  const orders = [
    ...new Map((pages.data?.pages.flatMap((page) => page.data) ?? []).map((order) => [order.orderId, order])).values(),
  ]
  const online = useOnlinePayment(orders.some((order) => order.bookings.some((booking) => payableOnline(booking))))

  const list = () => {
    if (pages.isError) return <ErrorView inline title={t('myBookings.loadError')} />
    if (!pages.data) return null
    if (orders.length === 0)
      return (
        <Card>
          <EmptyBlock>
            <BookingsIcon />
            <Typography variant="subtitle1" component="p">
              {t(`myBookings.empty.${scope}`)}
            </Typography>
            {scope === 'upcoming' && (
              <Button component={Link} to={BOOK_ROUTE}>
                {t('myBookings.book')}
              </Button>
            )}
          </EmptyBlock>
        </Card>
      )
    return (
      <>
        <Cards key={scope}>
          {orders.map((order) => {
            const [only, ...others] = order.bookings
            return only && others.length === 0 ? (
              <BookingCard key={order.orderId} booking={only} online={online} />
            ) : (
              <OrderCard key={order.orderId} order={order} online={online} />
            )
          })}
        </Cards>
        {pages.hasNextPage && (
          <MoreRow>
            <Button
              variant="text"
              loading={pages.isFetchingNextPage}
              onClick={() => {
                void pages.fetchNextPage()
              }}
            >
              {t('myBookings.loadMore')}
            </Button>
          </MoreRow>
        )}
      </>
    )
  }

  return (
    <>
      <Header>
        <Typography variant="h1">{t('myBookings.title')}</Typography>
        <SegmentedControl
          label={t('myBookings.scopeLabel')}
          value={scope}
          options={[
            { value: 'upcoming', label: t('myBookings.scope.upcoming') },
            { value: 'past', label: t('myBookings.scope.past') },
          ]}
          onChange={(next) => {
            setParams(next === 'past' ? { [SCOPE_PARAM]: next } : {}, { replace: true })
          }}
        />
      </Header>
      <LoadSwap loading={pages.isPending} skeleton={<MyBookingsSkeleton />}>
        {list()}
      </LoadSwap>
    </>
  )
}
