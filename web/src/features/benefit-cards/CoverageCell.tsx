import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { AutosaveCell } from 'src/components/form/AutosaveCell'

import { CellRow } from './BenefitCardsView.styles'
import { coverageSchema } from './provider.schema'

import type { ProviderWrites } from './useProviderWrites'
import type { BenefitActivityDto } from 'src/api/model'

type CoverageCellProps = { activity: BenefitActivityDto; minutes: number | null; writes: ProviderWrites }

// How much play one card covers on one sport (BEN-1): "30 min", or empty for "nepokryto", which removes the coverage.
export const CoverageCell = ({ activity, minutes, writes }: CoverageCellProps) => {
  const { t } = useTranslation()
  const format = (value: number | null) => (value === null ? '' : t('benefitCards.coverage.minutes', { count: value }))
  return (
    <CellRow>
      <Typography variant="subtitle1" color={minutes === null ? 'textSecondary' : undefined}>
        {activity.name}
      </Typography>
      <AutosaveCell
        label={t('benefitCards.coverage.label', { activity: activity.name })}
        initial={format(minutes)}
        schema={coverageSchema}
        format={format}
        save={(value) => writes.setCoverage(activity.id, value)}
        describe={writes.describe}
        placeholder={t('benefitCards.coverage.none')}
        wholeNumberUnit={t('benefitCards.coverage.unit')}
      />
    </CellRow>
  )
}
