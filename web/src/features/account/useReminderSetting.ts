import { useQueryClient } from '@tanstack/react-query'

import { getMeGetQueryKey, useMeUpdateProfile } from 'src/api/endpoints/me/me'
import { useImmediateSetting } from 'src/common/useImmediateSetting'

import { updateCachedProfile } from './account.cache'
import { useMeRefresh } from './useMeRefresh'

const REMINDER_SCOPE = { id: 'me-reminder-emails' }

export const useReminderSetting = (saved: boolean) => {
  const queryClient = useQueryClient()
  const { onError } = useMeRefresh()
  const updateProfile = useMeUpdateProfile({
    mutation: {
      scope: REMINDER_SCOPE,
      onSuccess: (profile) => {
        updateCachedProfile(queryClient, () => profile)
      },
    },
  })
  return useImmediateSetting({
    saved,
    save: (reminderEmails: boolean) => updateProfile.mutateAsync({ data: { reminderEmails } }),
    readKey: getMeGetQueryKey(),
    onError,
  })
}
