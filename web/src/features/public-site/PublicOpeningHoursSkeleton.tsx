import { useTranslation } from 'react-i18next'
import { Skeleton } from '@mui/material'

import { tokens } from 'src/app/tokens'

import { InfoSection } from './PublicHomeDetails.styles'
import { TodayRow } from './PublicOpeningHours.styles'

// The hours' shape while they load: today's line with its badge, then the "Celý týden" link.
export const PublicOpeningHoursSkeleton = () => {
  const { t } = useTranslation()
  return (
    <InfoSection role="status" aria-busy="true" aria-label={t('publicHome.hours.title')}>
      <TodayRow>
        <Skeleton variant="text" width="55%" />
        <Skeleton variant="rounded" width="25%" />
      </TodayRow>
      <Skeleton variant="text" width="35%" height={tokens.space.minTarget} />
    </InfoSection>
  )
}
