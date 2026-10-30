import { useTranslation } from 'react-i18next'
import { Skeleton } from '@mui/material'

import { mockupTokens } from 'src/app/tokens'
import { StackCard } from 'src/components/StackCard'

import { Grow, Section, WhoRow } from './SupportAccessView.styles'

const { space } = mockupTokens

// The first read's shape (G-S1): a section label over one request card, its avatar, two lines and the reason block.
export const SupportAccessSkeleton = () => {
  const { t } = useTranslation()
  return (
    <Section aria-busy="true" aria-label={t('common.loading')}>
      <Skeleton variant="text" width="20%" />
      <StackCard>
        <WhoRow>
          <Skeleton variant="circular" width={space.avatar} height={space.avatar} />
          <Grow>
            <Skeleton variant="text" width="45%" />
            <Skeleton variant="text" width="60%" />
          </Grow>
        </WhoRow>
        <Skeleton variant="rounded" height={space.listItemHeight} />
      </StackCard>
    </Section>
  )
}
