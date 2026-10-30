import { Skeleton } from '@mui/material'

import { TableSkeleton } from 'src/components/TableSkeleton'

import { Table } from './CustomerGroupsView.styles'

const ROWS = 5
const COLUMNS = 3

// The groups table's shape while it loads: the name, then the way in, the validity and the count.
export const GroupsTableSkeleton = () => (
  <TableSkeleton rows={ROWS} columns={COLUMNS} table={Table} lead={<Skeleton variant="text" width="60%" />} />
)
