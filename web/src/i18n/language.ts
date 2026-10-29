import type { Language } from './i18n'
import type { i18n as I18n } from 'i18next'

const LANGUAGE_STORAGE_KEY = 'bts-language'

const isLanguage = (value: unknown): value is Language => value === 'cs' || value === 'en'

const storedLanguage = () => {
  try {
    return window.localStorage.getItem(LANGUAGE_STORAGE_KEY)
  } catch {
    return null
  }
}

const browserLanguage = (): Language => (window.navigator.language.toLowerCase().startsWith('cs') ? 'cs' : 'en')

// A language the user chose wins over the centre default; without a centre the browser decides.
export const resolveLanguage = (centreDefault: Language | null): Language => {
  const stored = storedLanguage()
  if (isLanguage(stored)) return stored
  return centreDefault ?? browserLanguage()
}

const storeLanguage = (language: Language) => {
  try {
    window.localStorage.setItem(LANGUAGE_STORAGE_KEY, language)
  } catch {
    // Storage is a convenience: without it the profile language still applies after the next sign-in.
  }
}

// Switches the UI now and remembers the choice on this device for the next visit before sign-in.
export const applyLanguage = (i18n: I18n, language: Language) => {
  storeLanguage(language)
  document.documentElement.lang = language
  void i18n.changeLanguage(language)
}

export const currentLanguage = (i18n: I18n): Language => (isLanguage(i18n.language) ? i18n.language : 'cs')
