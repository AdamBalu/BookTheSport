import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { AutosaveCell } from 'src/components/form/AutosaveCell'
import { SectionCard } from 'src/components/SectionCard'

import { nextDocumentNumber, SERIES_KINDS } from './company.format'
import { seriesNumberSchema, seriesPatternSchema } from './company.schema'
import { SeriesCell, SeriesRow } from './CompanyView.styles'

import type { CompanyWrites } from './useCompanyWrites'
import type { NumberSeriesDto } from 'src/api/model'

type NumberSeriesCardProps = { series: readonly NumberSeriesDto[]; writes: CompanyWrites }

// "Číselné řady" (G-P7, D5): three series. The pattern's status sits to its left, the number's inside it at its start.
// The api refuses a lower number and a bad pattern; the X's tooltip says why.
export const NumberSeriesCard = ({ series, writes }: NumberSeriesCardProps) => {
  const { t } = useTranslation()
  return (
    <SectionCard title={t('company.series.title')}>
      {SERIES_KINDS.map((kind) => {
        const row = series.find((item) => item.kind === kind)
        if (!row) return null
        const label = t(`company.series.${kind}`)
        return (
          <SeriesRow key={kind}>
            <div>
              <Typography variant="subtitle1">{label}</Typography>
              <Typography variant="caption" component="p">
                {t('company.series.next', { number: nextDocumentNumber(row) })}
              </Typography>
            </div>
            <AutosaveCell
              label={t('company.series.pattern', { series: label })}
              place="beside"
              cell={SeriesCell}
              initial={row.pattern}
              schema={seriesPatternSchema}
              format={(pattern) => pattern}
              save={(pattern) => writes.patchSeries(kind, { pattern })}
              describe={writes.describe}
            />
            <AutosaveCell
              label={t('company.series.number', { series: label })}
              cell={SeriesCell}
              wholeNumberUnit=""
              initial={String(row.nextNumber)}
              schema={seriesNumberSchema}
              format={String}
              save={(nextNumber) => writes.patchSeries(kind, { nextNumber })}
              describe={writes.describe}
            />
          </SeriesRow>
        )
      })}
    </SectionCard>
  )
}
