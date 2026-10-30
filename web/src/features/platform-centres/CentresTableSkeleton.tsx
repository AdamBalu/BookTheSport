import { Skeleton } from '@mui/material'

import { TableSkeleton } from 'src/components/TableSkeleton'

const ROWS = 4
const COLUMNS = 3

// A console table's shape while it loads: the two-line centre cell, then the short cells.
export const CentresTableSkeleton = ({ columns = COLUMNS }: { columns?: number }) => (
  <TableSkeleton
    rows={ROWS}
    columns={columns}
    lead={
      <>
        <Skeleton variant="text" width="60%" />
        <Skeleton variant="text" width="40%" />
      </>
    }
  />
)
