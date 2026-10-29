import { useQueryClient } from '@tanstack/react-query'

import { useMeSetMarketingConsent } from 'src/api/endpoints/me/me'

import { updateCachedProfile } from './account.cache'
import { useImmediateSetting } from './useImmediateSetting'

const MARKETING_SCOPE = { id: 'me-marketing-consent' }

export const useMarketingSetting = (saved: boolean) => {
  const queryClient = useQueryClient()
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
  })
}
