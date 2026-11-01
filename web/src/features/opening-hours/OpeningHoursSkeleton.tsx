import { useTranslation } from 'react-i18next'
import { Skeleton, Typography } from '@mui/material'

import { mockupTokens, tokens } from 'src/app/tokens'
import { ColumnsGrid } from 'src/components/ColumnsGrid'
import { PageHeader, TitleBlock } from 'src/components/PageHeader.styles'
import { SectionColumn } from 'src/components/SectionColumn'

import { ListCardSkeleton } from './ListCardSkeleton'
import { CLOSURE_SKELETON_ROWS, EXCEPTION_SKELETON_ROWS } from './openingHours.constants'
import { WeekSkeleton } from './WeekSkeleton'

const { headerBones } = mockupTokens

// The page's shape while the courts load: its real title, the scope dropdown, the week and the two lists.
export const OpeningHoursSkeleton = () => {
  const { t } = useTranslation()
  return (
    <>
      <PageHeader>
        <TitleBlock>
          <Typography variant="h1">{t('openingHours.title')}</Typography>
          <Typography variant="caption" component="p">
            {t('openingHours.caption')}
          </Typography>
        </TitleBlock>
        <Skeleton variant="rounded" width={headerBones.hoursSave} height={tokens.space.minTarget} />
      </PageHeader>
      <Skeleton variant="rounded" width={headerBones.hoursScope} height={mockupTokens.space.controlHeight} />
      <ColumnsGrid>
        <WeekSkeleton />
        <SectionColumn>
          <ListCardSkeleton rows={EXCEPTION_SKELETON_ROWS} />
          <ListCardSkeleton rows={CLOSURE_SKELETON_ROWS} />
        </SectionColumn>
      </ColumnsGrid>
    </>
  )
}
