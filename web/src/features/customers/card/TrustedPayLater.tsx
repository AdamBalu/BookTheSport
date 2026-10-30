import { Typography } from '@mui/material'

import { ShieldIcon } from 'src/components/icons/icons'

import { FlatCard, Grow } from './CustomerCardView.styles'
import { useCardCopy } from './useCardCopy'

// G-C9: the trusted pay-later line under the limit card (BKG-5), only while it is on.
export const TrustedPayLater = ({ trusted }: { trusted: boolean }) => {
  const { t } = useCardCopy()
  if (!trusted) return null
  return (
    <FlatCard>
      <ShieldIcon />
      <Grow>
        <Typography variant="subtitle1">{t('customerCard.payLater.title')}</Typography>
        <Typography variant="caption" component="p">
          {t('customerCard.payLater.caption')}
        </Typography>
      </Grow>
    </FlatCard>
  )
}
