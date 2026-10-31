import { useTranslation } from 'react-i18next'

import { area } from './gridArea'
import { closedRuns, type GridColumn } from './gridLayout'

// Mockup .bk.closed of screen-reception-week: "Zavřeno" over each stretch of a day's striped time, a weekend morning.
export const ClosedNotes = ({ columns }: { columns: readonly GridColumn[] }) => {
  const { t } = useTranslation()
  return columns.map((column, at) =>
    closedRuns(column.off).map(({ row, rows }) => (
      <span key={`n:${column.source.key}:${String(row)}`} className="closedNote" style={area(at, row, rows)}>
        {t('receptionCalendar.closed')}
      </span>
    )),
  )
}
