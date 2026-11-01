import { Typography } from '@mui/material'

import { CardPaperButton } from 'src/components/PaperButton'
import { StackCard } from 'src/components/StackCard'
import { StatusBadge } from 'src/components/StatusBadge'

import { Between } from './CustomerCardView.styles'
import { useCardCopy } from './useCardCopy'
import { useStandingActions } from './useStandingActions'

import type { CustomerCardDto } from 'src/api/model'

// G-C7: the BKG-7 strikes in the centre's window against its count, the deposit it asks for, and the lift for staff; a
// lift says when. With the rule off the card is hidden.
export const LimitCard = ({ card }: { card: CustomerCardDto }) => {
  const copy = useCardCopy()
  const { t } = copy
  const { liftLimit, lifting } = useStandingActions(card.id)
  const { limit } = card
  if (!limit.enabled) return null
  const days = t('customerCard.limit.window', { count: limit.periodDays })
  const deposit = copy.money(limit.depositMinor)
  return (
    <StackCard component="section" aria-label={t('customerCard.limit.title')}>
      <Between>
        <Typography variant="subtitle1" component="h2">
          {t('customerCard.limit.title')}
        </Typography>
        <Typography variant="subtitle1" component="p">
          {t('customerCard.limit.strikes', { strikes: limit.strikes, count: limit.count })}
        </Typography>
      </Between>
      <Typography variant="caption" component="p">
        {limit.limited
          ? t('customerCard.limit.limitedCaption', { window: days })
          : t('customerCard.limit.caption', { window: days, count: limit.count, deposit })}
      </Typography>
      <Between>
        <StatusBadge tone={limit.limited ? 'pending' : 'done'}>
          {limit.limited ? t('customerCard.limit.limitedBadge', { amount: deposit }) : t('customerCard.limit.free')}
        </StatusBadge>
        <Typography variant="caption" component="p">
          {t('customerCard.limit.counts', { noShows: limit.noShows, lateCancels: limit.lateCancels })}
        </Typography>
      </Between>
      {limit.limited && !card.viewer.support && (
        <Between>
          <Typography variant="caption" component="p">
            {t('customerCard.limit.liftHint')}
          </Typography>
          <CardPaperButton size="small" loading={lifting} onClick={liftLimit}>
            {t('customerCard.limit.lift')}
          </CardPaperButton>
        </Between>
      )}
      {!limit.limited && limit.liftedAt && (
        <Typography variant="caption" component="p">
          {t('customerCard.limit.lifted', { date: copy.instantShortDate(limit.liftedAt) })}
        </Typography>
      )}
    </StackCard>
  )
}
