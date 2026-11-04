import { Typography } from '@mui/material'

import { StackCard } from 'src/components/StackCard'
import { StatusBadge } from 'src/components/StatusBadge'

import { Between } from './CustomerCardView.styles'
import { useCardCopy } from './useCardCopy'

import type { CustomerCardDto } from 'src/api/model'

// Plan §1: the centre's top-up rule against this customer, as LimitCard shows BKG-7. The desk books anyway; the badge
// says whether the rule stops them online and by how much. Hidden while the rule (or Kredit) is off.
export const TopUpRuleCard = ({ card }: { card: CustomerCardDto }) => {
  const copy = useCardCopy()
  const { t } = copy
  const rule = card.topUpRule
  if (rule === null) return null
  const short = rule.missingMinor > 0
  return (
    <StackCard component="section" aria-label={t('customerCard.topUpRule.title')}>
      <Typography variant="subtitle1" component="h2">
        {t('customerCard.topUpRule.title')}
      </Typography>
      <Typography variant="caption" component="p">
        {rule.currentMinor === null
          ? t('customerCard.topUpRule.hadBooking')
          : t(`customerCard.topUpRule.${rule.mode}`, {
              required: copy.money(rule.requiredMinor),
              current: copy.money(rule.currentMinor),
            })}
      </Typography>
      <Between>
        <StatusBadge tone={short ? 'pending' : 'done'}>
          {short
            ? t('customerCard.topUpRule.missing', { amount: copy.money(rule.missingMinor) })
            : t('customerCard.topUpRule.met')}
        </StatusBadge>
        {short && (
          <Typography variant="caption" component="p">
            {t('customerCard.topUpRule.deskNote')}
          </Typography>
        )}
      </Between>
    </StackCard>
  )
}
