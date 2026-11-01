import { useTranslation } from 'react-i18next'
import { Skeleton } from '@mui/material'

import { DataTable, TableFrame } from './DataTable.styles'

import type { ReactNode } from 'react'

type TableSkeletonProps = { rows: number; columns: number; lead: ReactNode; head?: ReactNode; table?: typeof DataTable }

// A list table's shape while it loads: the lead cell the table draws first, then one line per short cell.
export const TableSkeleton = ({ rows, columns, lead, head, table: Table = DataTable }: TableSkeletonProps) => {
  const { t } = useTranslation()
  return (
    <TableFrame aria-busy="true" aria-label={t('common.loading')}>
      <Table>
        {head && <thead>{head}</thead>}
        <tbody>
          {Array.from({ length: rows }, (_, row) => (
            <tr key={row}>
              <td>{lead}</td>
              {Array.from({ length: columns }, (_, column) => (
                <td key={column}>
                  <Skeleton variant="text" />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </Table>
    </TableFrame>
  )
}
