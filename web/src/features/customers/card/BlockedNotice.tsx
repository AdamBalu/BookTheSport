import { useId } from 'react'
import { Typography } from '@mui/material'

import { LockIcon } from 'src/components/icons/icons'
import { PaperButton } from 'src/components/PaperButton'

import { BlockedBanner, Grow } from './CustomerCardView.styles'
import { useBlockCopy } from './useBlockCopy'
import { useCardCopy } from './useCardCopy'
import { useStandingActions } from './useStandingActions'

import type { CustomerCardDto } from 'src/api/model'

// G-C8: the blocked banner under the header: why, who and when (staff-internal), and "Odblokovat" for staff.
export const BlockedNotice = ({ card }: { card: CustomerCardDto }) => {
  const copy = useCardCopy()
  const titleId = useId()
  const blockCopy = useBlockCopy()
  const { unblock, unblocking } = useStandingActions(card.id)
  if (!card.blocked) return null
  const { since, reason, byName } = card.blocked
  return (
    <BlockedBanner role="status" aria-labelledby={titleId}>
      <LockIcon />
      <Grow>
        <Typography id={titleId} variant="subtitle1">
          {blockCopy.banner}
        </Typography>
        <Typography variant="caption" component="p">
          {copy.join(reason, copy.staff(byName), copy.instantDate(since))}
        </Typography>
      </Grow>
      {!card.viewer.support && (
        <PaperButton size="small" loading={unblocking} onClick={unblock}>
          {copy.t('customerCard.blocked.unblock')}
        </PaperButton>
      )}
    </BlockedBanner>
  )
}
