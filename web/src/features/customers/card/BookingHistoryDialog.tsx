import { useId, useState } from 'react'
import { IconButton, Skeleton, Typography } from '@mui/material'
import { keepPreviousData } from '@tanstack/react-query'

import { useCustomerBookingsGetAll } from 'src/api/endpoints/customer-desk/customer-desk'
import { mockupTokens } from 'src/app/tokens'
import { Frame, Header } from 'src/components/AppDialog.styles'
import { Button } from 'src/components/Button'
import { EmptyBlock } from 'src/components/EmptyBlock'
import { BookingsIcon, CloseIcon } from 'src/components/icons/icons'
import { ListSurface } from 'src/components/ListSurface.styles'
import { LoadSwap } from 'src/components/motion/LoadSwap'
import { SegmentedControl } from 'src/components/SegmentedControl'

import { BookingRow } from './BookingRow'
import { DialogBody, DialogTitle } from './CustomerCardView.styles'
import { useCardCopy } from './useCardCopy'

import type { CustomerBookingScope, CustomerCardDto } from 'src/api/model'

const PAGE_SIZE = 10
const SKELETON_ROWS = 3

type BookingHistoryDialogProps = { card: CustomerCardDto; open: boolean; onClose: () => void }

// G-C5: every booking of the customer, upcoming ascending or past descending; "Načíst další" reads ten more.
export const BookingHistoryDialog = ({ card, open, onClose }: BookingHistoryDialogProps) => {
  const { t } = useCardCopy()
  const titleId = useId()
  const [scope, setScope] = useState<CustomerBookingScope>('past')
  const [pages, setPages] = useState(1)
  const history = useCustomerBookingsGetAll(
    card.id,
    { scope, pageNumber: 0, pageSize: PAGE_SIZE * pages },
    { query: { enabled: open, placeholderData: keepPreviousData } },
  )
  const rows = history.data?.data ?? []
  return (
    <Frame
      open={open}
      onClose={onClose}
      aria-labelledby={titleId}
      fullWidth
      paperWidth={mockupTokens.customerCard.historyDialogWidth}
    >
      <DialogBody>
        <Header>
          <DialogTitle>
            <Typography id={titleId} variant="h2" component="h2">
              {t('customerCard.history.title')}
            </Typography>
            <Typography variant="caption" component="p">
              {t('customerCard.history.caption', {
                name: `${card.firstName} ${card.lastName}`,
                count: card.bookings.historyCount,
              })}
            </Typography>
          </DialogTitle>
          <IconButton aria-label={t('common.action.close')} onClick={onClose}>
            <CloseIcon />
          </IconButton>
        </Header>
        <SegmentedControl<CustomerBookingScope>
          label={t('customerCard.history.scope')}
          value={scope}
          options={[
            { value: 'upcoming', label: t('customerCard.history.upcoming') },
            { value: 'past', label: t('customerCard.history.past') },
          ]}
          onChange={(next) => {
            setScope(next)
            setPages(1)
          }}
          onSurface
        />
        <LoadSwap
          loading={history.isPending}
          skeleton={
            <ListSurface aria-busy="true" aria-label={t('common.loading')}>
              {Array.from({ length: SKELETON_ROWS }, (_, index) => (
                <Skeleton key={index} variant="rectangular" height={mockupTokens.space.listItemHeight} />
              ))}
            </ListSurface>
          }
        >
          {history.isError && (
            <Typography variant="caption" component="p">
              {t('customerCard.history.failed')}
            </Typography>
          )}
          {history.isSuccess && rows.length === 0 && (
            <EmptyBlock dense>
              <BookingsIcon />
              <Typography variant="caption" component="p">
                {t(`customerCard.history.empty.${scope}`)}
              </Typography>
            </EmptyBlock>
          )}
          {rows.length > 0 && (
            <ListSurface>
              {rows.map((booking) => (
                <BookingRow key={booking.id} booking={booking} wide />
              ))}
            </ListSurface>
          )}
          {history.data && history.data.total > rows.length && (
            <Button
              variant="text"
              className="more"
              loading={history.isFetching}
              onClick={() => {
                setPages(pages + 1)
              }}
            >
              {t('customerCard.history.more')}
            </Button>
          )}
        </LoadSwap>
      </DialogBody>
    </Frame>
  )
}
