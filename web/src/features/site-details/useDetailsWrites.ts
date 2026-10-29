import { useIsMutating, useQueryClient } from '@tanstack/react-query'

import { getSiteDetailsUpdateMutationKey, getSiteGetQueryKey } from 'src/api/endpoints/site/site'

import type { SiteAdminDto, SiteDetailsDto } from 'src/api/model'

// The page save and a text save both send every field: one waits for the other, and each builds its body from the
// details as they are now in the cache (the other's answer included), so neither undoes the other.
export const useDetailsWrites = (rendered: SiteDetailsDto) => {
  const queryClient = useQueryClient()
  const saving = useIsMutating({ mutationKey: getSiteDetailsUpdateMutationKey() }) > 0
  const latest = () => queryClient.getQueryData<SiteAdminDto>(getSiteGetQueryKey())?.details ?? rendered
  return { saving, latest }
}
