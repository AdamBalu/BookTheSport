import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'

import { getMeGetQueryKey, useMeUpdateProfile } from 'src/api/endpoints/me/me'
import { useImmediateSetting } from 'src/common/useImmediateSetting'
import { applyLanguage, currentLanguage } from 'src/i18n/language'

import { updateCachedProfile } from './account.cache'
import { useMeRefresh } from './useMeRefresh'

import type { Language } from 'src/i18n/i18n'

const LANGUAGE_SCOPE = { id: 'me-language' }

// The UI switches on the tap; the profile keeps the choice for the next sign-in (design §6).
export const useLanguageSetting = () => {
  const { i18n } = useTranslation()
  const queryClient = useQueryClient()
  const { onError } = useMeRefresh()
  const updateProfile = useMeUpdateProfile({
    mutation: {
      scope: LANGUAGE_SCOPE,
      onSuccess: (profile) => {
        updateCachedProfile(queryClient, () => profile)
      },
    },
  })
  return useImmediateSetting<Language>({
    saved: currentLanguage(i18n),
    save: (language) => updateProfile.mutateAsync({ data: { language } }),
    show: (language) => {
      applyLanguage(i18n, language)
    },
    readKey: getMeGetQueryKey(),
    onError,
  })
}
