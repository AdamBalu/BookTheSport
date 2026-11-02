import { useTranslation } from 'react-i18next'
import { Skeleton, Typography } from '@mui/material'

import { mockupTokens, tokens } from 'src/app/tokens'
import { CaptionBone, PageHeader, TitleBlock } from 'src/components/PageHeader.styles'
import { Split } from 'src/components/SplitList.styles'

const { headerBones } = mockupTokens

// The page's shape while the sports load: its real title, the list and the selected sport's one card.
export const SportsSkeleton = () => {
  const { t } = useTranslation()
  return (
    <>
      <PageHeader>
        <TitleBlock>
          <Typography variant="h1">{t('nav.activities')}</Typography>
          <Typography variant="caption" component="p">
            <CaptionBone variant="text" phone={headerBones.resourcesCaptionPhone} />
          </Typography>
        </TitleBlock>
        <Skeleton variant="rounded" width={headerBones.resourcesNew} height={tokens.space.minTarget} />
      </PageHeader>
      <Split role="status" aria-busy="true" aria-label={t('common.loading')}>
        <Skeleton variant="rounded" height={headerBones.resourcesList} />
        <Skeleton variant="rounded" height={headerBones.resourcesList} />
      </Split>
    </>
  )
}
