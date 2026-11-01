import { useTranslation } from 'react-i18next'
import { Skeleton, Typography } from '@mui/material'

import { mockupTokens, tokens } from 'src/app/tokens'
import { CardBone } from 'src/components/CardBone'
import { PageHeader, TitleBlock } from 'src/components/PageHeader.styles'
import { SectionColumn } from 'src/components/SectionColumn'

import { DetailsGrid } from './SiteDetailsView.styles'

const { cardBones, headerBones } = mockupTokens

// The page's shape while the site loads: its real title, the detail cards, the photo grid and the texts list.
export const SiteDetailsSkeleton = () => {
  const { t } = useTranslation()
  return (
    <>
      <PageHeader>
        <Skeleton variant="circular" width={tokens.space.minTarget} height={tokens.space.minTarget} />
        <TitleBlock>
          <Typography variant="h1">{t('siteDetails.title')}</Typography>
          <Typography variant="caption" component="p">
            {t('siteDetails.subtitle')}
          </Typography>
        </TitleBlock>
        <Skeleton variant="rounded" width={headerBones.detailsSave} height={tokens.space.minTarget} />
      </PageHeader>
      <DetailsGrid role="status" aria-busy="true" aria-label={t('common.loading')}>
        {[cardBones.detailsLeft, cardBones.detailsRight].map((cards, column) => (
          <SectionColumn key={column}>
            {cards.map((size, card) => (
              <CardBone key={card} size={size} />
            ))}
          </SectionColumn>
        ))}
      </DetailsGrid>
    </>
  )
}
