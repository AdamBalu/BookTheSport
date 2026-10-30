import { useQueryClient } from '@tanstack/react-query'

import { getMeGetQueryKey, useMeSetMarketingConsent } from 'src/api/endpoints/me/me'
import { useImmediateSetting } from 'src/common/useImmediateSetting'

import { updateCachedProfile } from './account.cache'
import { useMeRefresh } from './useMeRefresh'

const MARKETING_SCOPE = { id: 'me-marketing-consent' }

export const useMarketingSetting = (saved: boolean) => {
  const queryClient = useQueryClient()
  const { onError } = useMeRefresh()
  const setMarketing = useMeSetMarketingConsent({
    mutation: {
      scope: MARKETING_SCOPE,
      onSuccess: (_, { data }) => {
        updateCachedProfile(queryClient, (profile) => ({ ...profile, marketingConsent: data.granted }))
      },
    },
  })
  return useImmediateSetting({
    saved,
    save: (granted: boolean) => setMarketing.mutateAsync({ data: { granted } }),
    readKey: getMeGetQueryKey(),
    onError,
  })
}
