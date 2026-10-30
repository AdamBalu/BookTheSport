import { useQuery } from '@tanstack/react-query'

import {
  customerGroupsGetAll,
  getCustomerGroupsGetAllQueryKey,
} from 'src/api/endpoints/customer-groups/customer-groups'

import type { CustomerGroupDto } from 'src/api/model'

// At most 20 active groups (they are price-list columns), but the archived tail has no limit: every page is read.
const GROUP_LIST = { includeArchived: true, pageSize: 200 }

const groupsFrom = async (pageNumber: number, signal: AbortSignal): Promise<CustomerGroupDto[]> => {
  const page = await customerGroupsGetAll({ ...GROUP_LIST, pageNumber }, signal)
  return pageNumber + 1 < page.pageCount ? [...page.data, ...(await groupsFrom(pageNumber + 1, signal))] : page.data
}

// The centre's groups, archived ones included; a group write invalidates them under the list's key.
export const useAllCustomerGroups = () =>
  useQuery({
    queryKey: [...getCustomerGroupsGetAllQueryKey(GROUP_LIST), 'allPages'],
    queryFn: ({ signal }) => groupsFrom(0, signal),
  })
