import { Skeleton } from '@mui/material'

import { TableSkeleton } from 'src/components/TableSkeleton'

const ROWS = 4
const COLUMNS = 3

// The table's shape while the list loads: the two-line centre cell, then the short cells.
export const CentresTableSkeleton = () => (
  <TableSkeleton
    rows={ROWS}
    columns={COLUMNS}
    lead={
      <>
        <Skeleton variant="text" width="60%" />
        <Skeleton variant="text" width="40%" />
      </>
    }
  />
)
