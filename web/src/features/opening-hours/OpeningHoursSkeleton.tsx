import { Skeleton } from '@mui/material'

import { mockupTokens, tokens } from 'src/app/tokens'
import { PageHeader, TitleBlock } from 'src/components/PageHeader.styles'
import { SectionColumn } from 'src/components/SectionColumn'

import { ListCardSkeleton } from './ListCardSkeleton'
import { CLOSURE_SKELETON_ROWS, EXCEPTION_SKELETON_ROWS } from './openingHours.constants'
import { HoursGrid } from './OpeningHoursView.styles'
import { WeekSkeleton } from './WeekSkeleton'

// The page's shape while the courts load: title row, the scope dropdown, the week and the two lists.
export const OpeningHoursSkeleton = () => (
  <>
    <PageHeader>
      <TitleBlock>
        <Skeleton variant="text" width="30%" height={tokens.type.pageTitle.size * 1.5} />
        <Skeleton variant="text" width="40%" />
      </TitleBlock>
    </PageHeader>
    <Skeleton
      variant="rounded"
      width={mockupTokens.hoursEditor.scopeSkeletonWidth}
      height={mockupTokens.space.controlHeight}
    />
    <HoursGrid>
      <WeekSkeleton />
      <SectionColumn>
        <ListCardSkeleton rows={EXCEPTION_SKELETON_ROWS} />
        <ListCardSkeleton rows={CLOSURE_SKELETON_ROWS} />
      </SectionColumn>
    </HoursGrid>
  </>
)
