import { useQueryClient } from '@tanstack/react-query'

import {
  getCustomerGroupsGetAllQueryKey,
  getCustomerGroupsGetQueryKey,
  getCustomerGroupsImpactQueryKey,
} from 'src/api/endpoints/customer-groups/customer-groups'

// A group write re-reads the list (names, rules, member counts, the archived tail), the group and its impact.
export const useGroupsRefresh = () => {
  const queryClient = useQueryClient()
  return (groupId?: string) => {
    const keys = [
      getCustomerGroupsGetAllQueryKey(),
      ...(groupId ? [getCustomerGroupsGetQueryKey(groupId), getCustomerGroupsImpactQueryKey(groupId)] : []),
    ]
    for (const queryKey of keys) void queryClient.invalidateQueries({ queryKey })
  }
}
