import type { Language } from './i18n'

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
