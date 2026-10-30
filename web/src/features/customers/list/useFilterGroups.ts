import { useCustomerGroupsGetAll } from 'src/api/endpoints/customer-groups/customer-groups'

import type { CustomerGroupDto } from 'src/api/model'

// A centre has at most 20 active groups (they are price-list columns), so one page holds them all.
const GROUP_LIST = { pageSize: 200 }

export type FilterGroup = Pick<CustomerGroupDto, 'id' | 'name'>

// The groups the list filters by, in their order. The default group is left out: it holds everyone, so as a filter it
// would change nothing.
export const useFilterGroups = (enabled: boolean): FilterGroup[] => {
  const groups = useCustomerGroupsGetAll(GROUP_LIST, { query: { enabled } })
  return (groups.data?.data ?? [])
    .filter((group) => !group.isDefault && group.archivedAt === null)
    .sort((left, right) => left.sortOrder - right.sortOrder)
}
