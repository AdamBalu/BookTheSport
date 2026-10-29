import { useQueryClient } from '@tanstack/react-query'

import { getMeGetQueryKey } from 'src/api/endpoints/me/me'
import { getStaffGetAllQueryKey } from 'src/api/endpoints/staff/staff'

// A staff change re-reads the list and /me: an admin editing their own permissions changes their own access.
export const useStaffRefresh = () => {
  const queryClient = useQueryClient()
  return () => {
    void queryClient.invalidateQueries({ queryKey: getStaffGetAllQueryKey() })
    void queryClient.invalidateQueries({ queryKey: getMeGetQueryKey() })
  }
}
