import { useTranslation } from 'react-i18next'

import type { Language } from './i18n'

type Bundles = Record<Language, Record<string, unknown>>

// Copy that ships with a DEV-only lazy chunk, never with the app's translation bundle: added on first use.
export const useBundledTranslation = (key: string, bundles: Bundles) => {
  const translation = useTranslation()
  Object.entries(bundles).forEach(([language, bundle]) => {
    if (!translation.i18n.getResource(language, 'translation', key)) {
      translation.i18n.addResourceBundle(language, 'translation', bundle, true, false)
    }
  })
  return translation
}
