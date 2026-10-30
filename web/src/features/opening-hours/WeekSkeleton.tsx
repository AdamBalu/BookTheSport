import { useTranslation } from 'react-i18next'
import { Skeleton } from '@mui/material'

import { mockupTokens } from 'src/app/tokens'
import { StackCard } from 'src/components/StackCard'

import { WEEKDAYS } from './schedule.format'

// The weekly card's shape while a version loads: its title and seven day rows.
export const WeekSkeleton = () => {
  const { t } = useTranslation()
  return (
    <StackCard role="status" aria-busy="true" aria-label={t('common.loading')}>
      <Skeleton variant="text" width="35%" />
      {WEEKDAYS.map((weekday) => (
        <Skeleton key={weekday} variant="rounded" height={mockupTokens.space.controlHeight} />
      ))}
    </StackCard>
  )
}
