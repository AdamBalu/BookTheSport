import { Skeleton } from '@mui/material'

import { tokens } from 'src/app/tokens'
import { StackCard } from 'src/components/StackCard'

import { TodayRow } from './PublicOpeningHours.styles'

// The hours card's shape while it loads: today's line with its badge, then the "Celý týden" link.
export const PublicOpeningHoursSkeleton = () => (
  <StackCard>
    <TodayRow>
      <Skeleton variant="text" width="55%" />
      <Skeleton variant="rounded" width="25%" />
    </TodayRow>
    <Skeleton variant="text" width="35%" height={tokens.space.minTarget} />
  </StackCard>
)
