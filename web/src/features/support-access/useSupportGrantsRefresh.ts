import { useQueryClient } from '@tanstack/react-query'

import { getSupportGrantsGetAllQueryKey } from 'src/api/endpoints/support-grants/support-grants'

// An approve, decline or revoke moves the grant to another section: the one list is read again.
export const useSupportGrantsRefresh = () => {
  const queryClient = useQueryClient()
  return () => queryClient.invalidateQueries({ queryKey: getSupportGrantsGetAllQueryKey() })
}
