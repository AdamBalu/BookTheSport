import { Skeleton } from '@mui/material'

import { mockupTokens } from 'src/app/tokens'
import { TableSkeleton } from 'src/components/TableSkeleton'

import { Person, Table } from './StaffView.styles'

const ROWS = 3
const COLUMNS = 4

// The table's shape while the list loads: avatar + name lines, then the short cells.
export const StaffTableSkeleton = () => (
  <TableSkeleton
    rows={ROWS}
    columns={COLUMNS}
    table={Table}
    lead={
      <Person>
        <Skeleton variant="circular" width={mockupTokens.space.avatar} height={mockupTokens.space.avatar} />
        <Skeleton variant="text" width="60%" />
      </Person>
    }
  />
)
