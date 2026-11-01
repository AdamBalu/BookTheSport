import { useTranslation } from 'react-i18next'
import { Skeleton } from '@mui/material'

import { mockupTokens } from 'src/app/tokens'
import { formatMinute } from 'src/utils/localTime'

import { Grid, Scroll } from './CalendarGrid.styles'
import { ROW_MINUTES, weekRows } from './gridLayout'
import { useBoxedGrid } from './useBoxedGrid'

const { receptionCalendar: cal } = mockupTokens
const MINUTES_PER_HOUR = 60
// Placeholder blocks: one or two per column, an hour each, at rows that differ from column to column.
const BLOCK_ROWS = 2
const STRIDES = [3, 11, 7, 15, 5, 13, 9]

type GridSkeletonProps = { columns: number; headers?: readonly string[] }

// G-R1: the grid while it loads (after 300 ms, kept at least 400 ms): the time column is real, the court headers
// (or the week's real day headers) and the blocks are placeholders.
export const GridSkeleton = ({ columns, headers }: GridSkeletonProps) => {
  const { t } = useTranslation()
  const rows = weekRows(cal.skeletonSpan)
  const count = (cal.skeletonSpan.endMinute - cal.skeletonSpan.startMinute) / ROW_MINUTES
  const { boxed, ref } = useBoxedGrid(cal.timeColumn + columns * cal.columnMin, false)
  return (
    <Scroll ref={ref} boxed={boxed}>
      <Grid columns={columns} rowCount={rows.length} settled role="status" aria-label={t('common.loading')}>
        <span className="ch" aria-hidden />
        {Array.from({ length: columns }, (_, column) => (
          <span key={column} className="ch">
            {headers?.[column] ?? (
              <Skeleton variant="rounded" width={cal.skeletonHeader} height={cal.skeletonHeaderHeight} />
            )}
          </span>
        ))}
        {rows.map((row, index) => [
          <span
            key={row.key}
            className={`tl${row.minute % MINUTES_PER_HOUR ? ' half' : ''}`}
            style={{ gridRow: index + 2 }}
          >
            {row.minute % MINUTES_PER_HOUR ? null : formatMinute(row.minute)}
          </span>,
          ...Array.from({ length: columns }, (_, column) => (
            <span
              key={`${row.key}|${String(column)}`}
              className={`ln${row.minute % MINUTES_PER_HOUR ? ' half' : ''}`}
              style={{ gridRow: index + 2, gridColumn: column + 2 }}
            />
          )),
        ])}
        {Array.from({ length: columns }, (_, column) => {
          const stride = STRIDES[column % STRIDES.length] ?? 1
          return [stride % (count - BLOCK_ROWS), (stride * 2 + 1) % (count - BLOCK_ROWS)].map((row) => (
            <Skeleton
              key={`${String(column)}-${String(row)}`}
              className="sk"
              variant="rounded"
              height="auto"
              style={{ gridColumn: column + 2, gridRow: `${String(row + 2)} / span ${String(BLOCK_ROWS)}` }}
            />
          ))
        })}
      </Grid>
    </Scroll>
  )
}
