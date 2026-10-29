import { initReactI18next } from 'react-i18next'
import { createInstance, type i18n as I18n } from 'i18next'

import cs from './locales/cs/translation.json'
import en from './locales/en/translation.json'

export type Language = 'cs' | 'en'

export const initI18n = (language: Language): I18n => {
  const instance = createInstance()
  void instance.use(initReactI18next).init({
    lng: language,
    resources: { cs: { translation: cs }, en: { translation: en } },
    interpolation: { escapeValue: false },
    initAsync: false,
  })
  return instance
}

export const i18n = initI18n('en')
