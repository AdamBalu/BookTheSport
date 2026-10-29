import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'

import { applyLanguage } from './language'

import type { Language } from './i18n'

// The profile language wins over the device choice once /me has loaded (design §6 precedence).
export const useApplyProfileLanguage = (language: Language | undefined) => {
  const { i18n } = useTranslation()
  useEffect(() => {
    if (language === undefined || language === i18n.language) return
    applyLanguage(i18n, language)
  }, [language, i18n])
}
