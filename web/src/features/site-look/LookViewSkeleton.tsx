import { useTranslation } from 'react-i18next'
import { Skeleton } from '@mui/material'

import { mockupTokens, tokens } from 'src/app/tokens'
import { PageHeader, TitleBlock } from 'src/components/PageHeader.styles'

import { LookGrid, SettingsColumn, StackCard } from './LookView.styles'

const SETTINGS_CARDS = 3

// The page's shape while the site loads: title row, the three settings cards and the preview card.
export const LookViewSkeleton = () => {
  const { t } = useTranslation()
  return (
    <SettingsColumn aria-busy="true" aria-label={t('common.loading')}>
      <PageHeader>
        <TitleBlock>
          <Skeleton variant="text" width="30%" height={tokens.type.pageTitle.size * tokens.type.pageTitle.lineHeight} />
          <Skeleton variant="text" width="50%" />
        </TitleBlock>
      </PageHeader>
      <LookGrid>
        <SettingsColumn>
          {Array.from({ length: SETTINGS_CARDS }, (_, card) => (
            <StackCard key={card}>
              <Skeleton variant="text" width="25%" />
              <Skeleton variant="rounded" height={mockupTokens.space.listItemHeight} />
            </StackCard>
          ))}
        </SettingsColumn>
        <StackCard>
          <Skeleton variant="text" width="35%" />
          <Skeleton variant="rounded" height={mockupTokens.space.previewSkeletonHeight} />
        </StackCard>
      </LookGrid>
    </SettingsColumn>
  )
}
