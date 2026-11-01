import { useTranslation } from 'react-i18next'
import { Skeleton } from '@mui/material'

import { mockupTokens } from 'src/app/tokens'
import { TableSkeleton } from 'src/components/TableSkeleton'

import { Person, Table } from './StaffView.styles'

const ROWS = 6
const COLUMNS = 5

// The table's shape while the list loads: its head, avatar + name lines, then the short cells.
export const StaffTableSkeleton = () => {
  const { t } = useTranslation()
  return (
    <TableSkeleton
      rows={ROWS}
      columns={COLUMNS}
      table={Table}
      head={
        <tr>
          <th scope="col">{t('staff.column.name')}</th>
          <th scope="col">{t('staff.column.role')}</th>
          <th scope="col">{t('staff.column.permissions')}</th>
          <th scope="col">{t('staff.column.twoFactor')}</th>
          <th scope="col">{t('staff.column.lastSignIn')}</th>
          <th scope="col" aria-label={t('staff.column.actions')} />
        </tr>
      }
      lead={
        <Person>
          <Skeleton variant="circular" width={mockupTokens.space.avatar} height={mockupTokens.space.avatar} />
          <Skeleton variant="text" width="60%" />
        </Person>
      }
    />
  )
}
