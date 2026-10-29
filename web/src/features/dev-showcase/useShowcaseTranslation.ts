import { useTranslation } from 'react-i18next'

import cs from './locales/cs.json'
import en from './locales/en.json'

const bundles = { cs, en }

// The showcase copy ships with this DEV-only lazy chunk, never with the app's translation bundle.
export const useShowcaseTranslation = () => {
  const translation = useTranslation()
  Object.entries(bundles).forEach(([language, bundle]) => {
    if (!translation.i18n.getResource(language, 'translation', 'devShowcase')) {
      translation.i18n.addResourceBundle(language, 'translation', bundle, true, false)
    }
  })
  return translation
}
