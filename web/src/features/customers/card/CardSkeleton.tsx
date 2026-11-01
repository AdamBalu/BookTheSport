import { useTranslation } from 'react-i18next'
import { Skeleton } from '@mui/material'
import { styled } from '@mui/material/styles'

import { mockupTokens, tokens } from 'src/app/tokens'

import {
  ActionBone,
  ActionRow,
  Badges,
  Block,
  Columns,
  HeaderCard,
  HeaderRow,
  Identity,
} from './CustomerCardView.styles'

const { customerCard: card, space } = mockupTokens

const ACTIONS = ['sell', 'check-in', 'pay', 'more']
const ICON_BUTTONS = ['edit', 'menu']
const LEFT_BLOCKS = [card.skeletonBlock, card.skeletonList, card.skeletonRow, card.skeletonList]
const RIGHT_BLOCKS = [card.skeletonRow, card.skeletonRow, card.skeletonBlock, card.skeletonRow]

// On a phone the two icon buttons leave the name and the contact line a narrow column, where both wrap.
const NameBone = styled(Skeleton)(({ theme }) => ({
  maxWidth: '100%',
  height: card.skeletonNameHeight,
  [theme.breakpoints.down('sm')]: { height: card.skeletonNameHeightPhone },
}))

const ContactBone = styled(Skeleton)(({ theme }) => ({
  height: card.skeletonContactHeight,
  [theme.breakpoints.down('sm')]: { height: card.skeletonContactHeightPhone },
}))

const SecondBadge = styled(Skeleton)(({ theme }) => ({ [theme.breakpoints.down('sm')]: { display: 'none' } }))

// G-C1: the card's shape while it loads: the header (avatar, name, contact line, the badges, the icon buttons, the
// actions), then the columns' blocks at their usual heights.
export const CardSkeleton = () => {
  const { t } = useTranslation()
  return (
    <>
      <HeaderCard aria-busy="true" aria-label={t('common.loading')} role="status">
        <HeaderRow>
          <Skeleton variant="circular" width={card.avatar} height={card.avatar} />
          <Identity>
            <NameBone variant="rounded" width={card.skeletonName} />
            <ContactBone variant="rounded" width={card.skeletonLine} />
            <Badges>
              <Skeleton variant="rounded" width={card.skeletonBadgeShort} height={space.badgeHeight} />
              <SecondBadge variant="rounded" width={card.skeletonBadgeShort} height={space.badgeHeight} />
            </Badges>
          </Identity>
          {ICON_BUTTONS.map((button) => (
            <Skeleton key={button} variant="circular" width={tokens.space.minTarget} height={tokens.space.minTarget} />
          ))}
        </HeaderRow>
        <ActionRow>
          {ACTIONS.map((action) => (
            <ActionBone key={action} variant="rounded" />
          ))}
        </ActionRow>
      </HeaderCard>
      <Columns aria-hidden>
        {[LEFT_BLOCKS, RIGHT_BLOCKS].map((blocks, column) => (
          <Block key={column}>
            {blocks.map((height, block) => (
              <Skeleton key={block} variant="rounded" height={height} />
            ))}
          </Block>
        ))}
      </Columns>
    </>
  )
}
