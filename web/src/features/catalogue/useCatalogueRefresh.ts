import { useQueryClient } from '@tanstack/react-query'

import {
  getActivitiesGetAllQueryKey,
  getActivitiesGetQueryKey,
  getAddOnsGetAllQueryKey,
  getAvailabilityGetQueryKey,
  getResourcesGetAllQueryKey,
  getResourcesGetQueryKey,
} from 'src/api/endpoints/catalogue/catalogue'

type Touched = { activityIds: readonly string[]; resourceId?: string }

// Any catalogue write re-reads both lists (an activity carries its court count, surfaces and season), availability
// (archives and seasons change it), and the touched activities, their add-ons and the touched court.
export const useCatalogueRefresh = () => {
  const queryClient = useQueryClient()
  return ({ activityIds, resourceId }: Touched) => {
    const keys = [
      getActivitiesGetAllQueryKey(),
      getResourcesGetAllQueryKey(),
      getAvailabilityGetQueryKey(),
      ...activityIds.flatMap((id) => [getActivitiesGetQueryKey(id), getAddOnsGetAllQueryKey(id)]),
      ...(resourceId ? [getResourcesGetQueryKey(resourceId)] : []),
    ]
    for (const queryKey of keys) void queryClient.invalidateQueries({ queryKey })
  }
}
