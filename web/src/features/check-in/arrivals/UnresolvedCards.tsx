import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { IconButton, Typography } from '@mui/material'
import { styled } from '@mui/material/styles'

import { useCheckInGetUnresolvedCards } from 'src/api/endpoints/check-in/check-in'
import { mockupTokens } from 'src/app/tokens'
import { Frame, Header, Surface } from 'src/components/AppDialog.styles'
import { BenefitCardIcon, ChevronRightIcon, CloseIcon } from 'src/components/icons/icons'
import { ListRowButton, ListSurface } from 'src/components/ListSurface.styles'
import { formatBookingDay } from 'src/utils/bookingFormat'
import { formatMinute } from 'src/utils/localTime'

import { CheckInSheet } from '../CheckInSheet'

import type { ArrivalDto } from 'src/api/model'

const { checkIn: ck } = mockupTokens
const REFRESH_MS = 30_000

const Grow = styled('div')({ flex: 1, minWidth: 0 })
const When = styled('div')({ width: ck.unresolvedWhen, flex: '0 0 auto' })
const SheetBody = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(6),
}))

type UnresolvedListProps = { titleId: string; items: readonly ArrivalDto[]; onOpen: (bookingId: string) => void }

const UnresolvedList = ({ titleId, items, onOpen }: UnresolvedListProps) => {
  const { t, i18n } = useTranslation()
  return (
    <>
      <Typography variant="caption" component="p">
        {t('checkIn.unresolved.caption')}
      </Typography>
      <ListSurface aria-labelledby={titleId}>
        {items.map((item) => (
          <ListRowButton
            key={item.bookingId}
            onClick={() => {
              onOpen(item.bookingId)
            }}
          >
            <When>
              <Typography variant="subtitle1" component="p" className="tnum">
                {formatMinute(item.startMinute)}
              </Typography>
              <Typography variant="caption" component="p" className="tnum">
                {formatBookingDay(item.date, i18n.language)}
              </Typography>
            </When>
            <Grow>
              <Typography variant="subtitle1" component="p">
                {item.customerName}
              </Typography>
              <Typography variant="caption" component="p">
                {[
                  item.activityName,
                  item.resourceName,
                  ...(item.benefit
                    ? [t('checkIn.benefit.mark', { cards: item.benefit.cards, provider: item.benefit.providerName })]
                    : []),
                ].join(' · ')}
              </Typography>
            </Grow>
            <ChevronRightIcon />
          </ListRowButton>
        ))}
      </ListSurface>
    </>
  )
}

type UnresolvedCardsProps = { wide: boolean; onOpen: (bookingId: string) => void }

// G-B12: "Karty k dořešení (3)" under the arrivals, hidden at 0: ended bookings whose cards were never confirmed, oldest
// first. An item opens the result with "Odbavit" and the no-show action; nothing happens by itself (benefit-cards §2.6).
export const UnresolvedCards = ({ wide, onOpen }: UnresolvedCardsProps) => {
  const { t } = useTranslation()
  const titleId = useId()
  const [open, setOpen] = useState(false)
  const unresolved = useCheckInGetUnresolvedCards({
    query: { refetchInterval: REFRESH_MS, refetchOnWindowFocus: true, retry: false },
  })
  const items = unresolved.data?.items ?? []
  if (items.length === 0) return null
  const title = t('checkIn.unresolved.title', { count: items.length })
  const close = () => {
    setOpen(false)
  }
  const pick = (bookingId: string) => {
    close()
    onOpen(bookingId)
  }
  const list = <UnresolvedList titleId={titleId} items={items} onOpen={pick} />
  return (
    <>
      <ListSurface>
        <ListRowButton
          aria-haspopup="dialog"
          onClick={() => {
            setOpen(true)
          }}
        >
          <BenefitCardIcon />
          <Grow>
            <Typography variant="subtitle1" component="p">
              {title}
            </Typography>
          </Grow>
          <ChevronRightIcon />
        </ListRowButton>
      </ListSurface>
      {wide ? (
        <Frame open={open} onClose={close} aria-labelledby={titleId} fullWidth paperWidth={ck.undoDialogWidth}>
          <Surface as="div">
            <Header>
              <Typography id={titleId} variant="h2" component="h2">
                {title}
              </Typography>
              <IconButton aria-label={t('common.action.close')} onClick={close}>
                <CloseIcon />
              </IconButton>
            </Header>
            {list}
          </Surface>
        </Frame>
      ) : (
        <CheckInSheet open={open} onClose={close} label={title}>
          <SheetBody>
            <Typography id={titleId} variant="h2" component="h2">
              {title}
            </Typography>
            {list}
          </SheetBody>
        </CheckInSheet>
      )}
    </>
  )
}
