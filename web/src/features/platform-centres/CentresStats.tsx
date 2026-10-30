import { useTranslation } from 'react-i18next'
import { Skeleton, Typography } from '@mui/material'

import { useHealthCheck } from 'src/api/endpoints/health/health'
import { usePlatformCentresGetSummary } from 'src/api/endpoints/platform/platform'
import { AlertIcon, CheckIcon } from 'src/components/icons/icons'

import { StatCard, StatGrid, SystemStatus } from './CentresView.styles'

import type { ReactNode } from 'react'

const Stat = ({ label, children }: { label: string; children: ReactNode }) => (
  <StatCard>
    <Typography variant="caption" component="p">
      {label}
    </Typography>
    {children}
  </StatCard>
)

type FigureProps = { value: number | undefined; failed: boolean }

// The count, its skeleton while /summary loads, or "—" with a muted caption when it failed (like the health tile).
const Figure = ({ value, failed }: FigureProps) => {
  const { t } = useTranslation()
  if (failed)
    return (
      <>
        <Typography variant="figure">{t('platform.centres.stats.noValue')}</Typography>
        <Typography variant="caption" component="p">
          {t('platform.centres.stats.unavailable')}
        </Typography>
      </>
    )
  return value === undefined ? (
    <Skeleton variant="text" width="30%" />
  ) : (
    <Typography variant="figure">{value}</Typography>
  )
}

// The three tiles of screen-platform-centres: active and suspended centres (/summary), the api's health (/health).
export const CentresStats = () => {
  const { t } = useTranslation()
  const summary = usePlatformCentresGetSummary()
  const health = useHealthCheck({ query: { retry: false } })
  return (
    <StatGrid>
      <Stat label={t('platform.centres.stats.active')}>
        <Figure value={summary.data?.active} failed={summary.isError} />
      </Stat>
      <Stat label={t('platform.centres.stats.suspended')}>
        <Figure value={summary.data?.suspended} failed={summary.isError} />
      </Stat>
      <Stat label={t('platform.centres.stats.system')}>
        {health.isPending ? (
          <Skeleton variant="text" width="60%" />
        ) : (
          <SystemStatus healthy={health.isSuccess}>
            {health.isSuccess ? <CheckIcon /> : <AlertIcon />}
            {t(health.isSuccess ? 'platform.centres.stats.systemOk' : 'platform.centres.stats.systemDown')}
          </SystemStatus>
        )}
      </Stat>
    </StatGrid>
  )
}
