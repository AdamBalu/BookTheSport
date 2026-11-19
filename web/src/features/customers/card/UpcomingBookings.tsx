import { useState } from 'react'
import { Card, Typography } from '@mui/material'

import { EmptyBlock } from 'src/components/EmptyBlock'
import { BookingsIcon, HistoryIcon } from 'src/components/icons/icons'
import { ListSurface } from 'src/components/ListSurface.styles'

import { BookingHistoryDialog } from './BookingHistoryDialog'
import { BookingRow } from './BookingRow'
import { Block, StartTextButton } from './CustomerCardView.styles'
import { useCardCopy } from './useCardCopy'

import type { CustomerCardDto } from 'src/api/model'

// G-C5: today's and the next bookings with their payment state, or the empty line; the whole history behind its count.
export const UpcomingBookings = ({ card }: { card: CustomerCardDto }) => {
  const { t } = useCardCopy()
  const [history, setHistory] = useState(false)
  const { upcoming, historyCount } = card.bookings
  return (
    <Block aria-label={t('customerCard.bookings.title')}>
      <Typography variant="subtitle1" component="h2">
        {t('customerCard.bookings.title')}
      </Typography>
      {upcoming.length > 0 ? (
        <ListSurface>
          {upcoming.map((booking) => (
            <BookingRow key={booking.id} booking={booking} />
          ))}
        </ListSurface>
      ) : (
        <Card>
          <EmptyBlock dense>
            <BookingsIcon />
            <Typography variant="caption" component="p">
              {t('customerCard.bookings.none')}
            </Typography>
          </EmptyBlock>
        </Card>
      )}
      <StartTextButton
        variant="text"
        size="small"
        startIcon={<HistoryIcon />}
        onClick={() => {
          setHistory(true)
        }}
      >
        {t('customerCard.bookings.history', { count: historyCount })}
      </StartTextButton>
      <BookingHistoryDialog
        card={card}
        open={history}
        onClose={() => {
          setHistory(false)
        }}
      />
    </Block>
  )
}
