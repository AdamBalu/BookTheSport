import { useTranslation } from 'react-i18next'
import { Skeleton } from '@mui/material'
import { styled } from '@mui/material/styles'

import { layout } from 'src/app/theme'
import { mockupTokens } from 'src/app/tokens'
import { StackCard } from 'src/components/StackCard'

import { WEEKDAYS } from './schedule.format'

const { headerBones, space } = mockupTokens

const Frame = styled(StackCard)(({ theme }) => ({
  minHeight: headerBones.hoursWeek[0],
  [theme.breakpoints.down('sm')]: { minHeight: headerBones.hoursWeek[1] },
}))

const Days = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.gap),
}))

// The weekly card's shape while a version loads: its head, seven day rows and the line under them.
export const WeekSkeleton = () => {
  const { t } = useTranslation()
  return (
    <Frame role="status" aria-busy="true" aria-label={t('common.loading')}>
      <Skeleton variant="rounded" width="35%" height={headerBones.hoursWeekHead} />
      <Days>
        {WEEKDAYS.map((weekday) => (
          <Skeleton key={weekday} variant="rounded" height={space.controlHeight} />
        ))}
      </Days>
      <Skeleton variant="text" width="60%" />
    </Frame>
  )
}
