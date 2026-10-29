import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { useIsMutating } from '@tanstack/react-query'

import { getMeUpdateProfileMutationKey } from 'src/api/endpoints/me/me'

import { applyLanguage } from './language'

import type { Language } from './i18n'

// The profile language wins over the device choice once /me has loaded (design §6 precedence) and whenever it changes,
// but not while a profile change is saving: /me may still carry the old language then. react-i18next hands out a new
// i18n object on every language change, so only a new profile value is acted on, never a new i18n object.
export const useApplyProfileLanguage = (language: Language | undefined) => {
  const { i18n } = useTranslation()
  const saving = useIsMutating({ mutationKey: getMeUpdateProfileMutationKey() }) > 0
  const applied = useRef<Language | undefined>(undefined)
  useEffect(() => {
    if (saving || language === undefined || language === applied.current) return
    applied.current = language
    if (language !== i18n.language) applyLanguage(i18n, language)
  }, [saving, language, i18n])
}
