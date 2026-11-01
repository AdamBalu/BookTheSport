import { useTranslation } from 'react-i18next'
import { Skeleton } from '@mui/material'

import { mockupTokens, tokens } from 'src/app/tokens'

import { Badges, Block, Columns, HeaderCard, HeaderRow, Identity } from './CustomerCardView.styles'

const { customerCard: card, space } = mockupTokens

const ACTIONS = ['sell', 'check-in', 'pay', 'more']

const SkeletonBlock = ({ height }: { height: number }) => <Skeleton variant="rounded" height={height} />

// G-C1: the card's shape while it loads: the header (avatar, name, contact line, two badges, the actions), then the columns.
export const CardSkeleton = () => {
  const { t } = useTranslation()
  return (
    <>
      <HeaderCard aria-busy="true" aria-label={t('common.loading')} role="status">
        <HeaderRow>
          <Skeleton variant="circular" width={card.avatar} height={card.avatar} />
          <Identity>
            <Skeleton variant="rounded" width={card.skeletonName} height={card.skeletonNameHeight} />
            <Skeleton variant="text" width={card.skeletonLine} />
            <Badges>
              <Skeleton variant="rounded" width={card.skeletonBadge} height={space.badgeHeight} />
              <Skeleton variant="rounded" width={card.skeletonBadgeShort} height={space.badgeHeight} />
            </Badges>
          </Identity>
        </HeaderRow>
        <Badges>
          {ACTIONS.map((action) => (
            <Skeleton key={action} variant="rounded" width={card.skeletonAction} height={tokens.space.minTarget} />
          ))}
        </Badges>
      </HeaderCard>
      <Columns aria-hidden>
        <Block>
          <SkeletonBlock height={card.skeletonBlock} />
          <Skeleton variant="text" width={card.skeletonLabel} />
          <SkeletonBlock height={card.skeletonRow} />
          <SkeletonBlock height={card.skeletonRow} />
        </Block>
        <Block>
          <Skeleton variant="text" width={card.skeletonLabelWide} />
          <SkeletonBlock height={card.skeletonRow} />
          <SkeletonBlock height={card.skeletonBlock} />
        </Block>
      </Columns>
    </>
  )
}
