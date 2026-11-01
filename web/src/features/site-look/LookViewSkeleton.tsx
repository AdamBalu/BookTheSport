import { useTranslation } from 'react-i18next'
import { Skeleton, Typography } from '@mui/material'

import { mockupTokens, tokens } from 'src/app/tokens'
import { CardBone } from 'src/components/CardBone'
import { PageHeader, TitleBlock } from 'src/components/PageHeader.styles'

import { Caption } from './ColoursCard.styles'
import { LookGrid, SettingsColumn } from './LookView.styles'

const { cardBones, headerBones } = mockupTokens

// The page's shape while the site loads: its real title, the settings cards and the preview card at their usual heights.
export const LookViewSkeleton = () => {
  const { t } = useTranslation()
  return (
    <>
      <PageHeader>
        <TitleBlock>
          <Typography variant="h1">{t('look.title')}</Typography>
          <Caption>{t('look.subtitle')}</Caption>
        </TitleBlock>
        <Skeleton variant="rounded" width={headerBones.lookPublish} height={tokens.space.minTarget} />
      </PageHeader>
      <LookGrid aria-busy="true" aria-label={t('common.loading')}>
        <SettingsColumn>
          {cardBones.lookSettings.map((size, card) => (
            <CardBone key={card} size={size} />
          ))}
        </SettingsColumn>
        <CardBone size={cardBones.lookPreview} />
      </LookGrid>
    </>
  )
}
