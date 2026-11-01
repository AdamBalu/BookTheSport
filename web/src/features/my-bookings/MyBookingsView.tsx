import { useTranslation } from 'react-i18next'
import { Link, useSearchParams } from 'react-router'
import { Card, Typography } from '@mui/material'

import { BOOK_ROUTE } from 'src/app/routes'
import { Button } from 'src/components/Button'
import { EmptyBlock } from 'src/components/EmptyBlock'
import { ErrorView } from 'src/components/ErrorView'
import { LoadSwap } from 'src/components/motion/LoadSwap'
import { useOnlinePayment } from 'src/components/payment/useOnlinePayment'
import { SegmentedControl } from 'src/components/SegmentedControl'

import { BookingCard } from './BookingCard'
import { payableOnline } from './myBookings.badges'
import { useMyBookingPages } from './myBookings.queries'
import { MyBookingsSkeleton } from './MyBookingsSkeleton'
import { Cards, Header, MoreRow } from './MyBookingsView.styles'

import type { MyBookingsScope } from 'src/api/model'

const SCOPE_PARAM = 'scope'

// screen-account-bookings: Nadcházející / Proběhlé (kept in the URL, so Zpět from a booking returns to the same
// list), a card per booking, "Načíst další" (G20), the empty lists (G19) and the loading cards.
export const MyBookingsView = () => {
  const { t } = useTranslation()
  const [params, setParams] = useSearchParams()
  const scope: MyBookingsScope = params.get(SCOPE_PARAM) === 'past' ? 'past' : 'upcoming'
  const pages = useMyBookingPages(scope)
  // A booking that moved between two page reads (a new one before it) comes back on the next page too.
  const bookings = [
    ...new Map((pages.data?.pages.flatMap((page) => page.data) ?? []).map((booking) => [booking.id, booking])).values(),
  ]
  const online = useOnlinePayment(bookings.some((booking) => payableOnline(booking)))

  const list = () => {
    if (pages.isError) return <ErrorView inline title={t('myBookings.loadError')} />
    if (!pages.data) return null
    if (bookings.length === 0)
      return (
        <Card>
          <EmptyBlock>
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
          {bookings.map((booking) => (
            <BookingCard key={booking.id} booking={booking} online={online} />
          ))}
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
