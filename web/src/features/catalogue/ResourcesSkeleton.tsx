import { useTranslation } from 'react-i18next'
import { Skeleton, Typography } from '@mui/material'

import { mockupTokens, tokens } from 'src/app/tokens'
import { CardBone } from 'src/components/CardBone'
import { CaptionBone, PageHeader, TitleBlock } from 'src/components/PageHeader.styles'
import { SectionColumn } from 'src/components/SectionColumn'
import { Split } from 'src/components/SplitList.styles'

const { cardBones, headerBones } = mockupTokens

// The page's shape while the catalogue loads: its real title, the sports list and the selected sport's cards.
export const ResourcesSkeleton = () => {
  const { t } = useTranslation()
  return (
    <>
      <PageHeader>
        <TitleBlock>
          <Typography variant="h1">{t('catalogue.title')}</Typography>
          <Typography variant="caption" component="p">
            <CaptionBone variant="text" phone={headerBones.resourcesCaptionPhone} />
          </Typography>
        </TitleBlock>
        <Skeleton variant="rounded" width={headerBones.resourcesNew} height={tokens.space.minTarget} />
        <Skeleton variant="rounded" width={headerBones.resourcesSave} height={tokens.space.minTarget} />
      </PageHeader>
      <Split role="status" aria-busy="true" aria-label={t('common.loading')}>
        <Skeleton variant="rounded" height={headerBones.resourcesList} />
        <SectionColumn>
          <Skeleton variant="rounded" width="35%" height={tokens.space.minTarget} />
          {cardBones.resources.map((size, card) => (
            <CardBone key={card} size={size} />
          ))}
        </SectionColumn>
      </Split>
    </>
  )
}
