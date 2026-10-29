import { initReactI18next } from 'react-i18next'
import i18n from 'i18next'

import translation from './locales/en/translation.json'

const UI_LANGUAGE = 'en' // per project — CLAUDE.md

void i18n.use(initReactI18next).init({
  lng: UI_LANGUAGE,
  resources: { [UI_LANGUAGE]: { translation } },
  interpolation: { escapeValue: false },
  initAsync: false, // bundled resources: initialise synchronously, before the first render
})

export { i18n }
