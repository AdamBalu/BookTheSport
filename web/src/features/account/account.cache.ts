import { getMeGetQueryKey } from 'src/api/endpoints/me/me'

import type { QueryClient } from '@tanstack/react-query'
import type { MeDto, MyProfileDto } from 'src/api/model'

export const updateCachedProfile = (queryClient: QueryClient, update: (profile: MyProfileDto) => MyProfileDto) => {
  queryClient.setQueriesData<MeDto>({ queryKey: getMeGetQueryKey() }, (me) =>
    me?.profile ? { ...me, profile: update(me.profile) } : me,
  )
}
