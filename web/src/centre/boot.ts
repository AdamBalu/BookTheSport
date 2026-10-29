import { createAppTheme } from 'src/app/theme'
import { initI18n } from 'src/i18n/i18n'
import { resolveLanguage } from 'src/i18n/language'

import { readCentreContext } from './centreContext'

// Boot order (ADR-0011): centre context → language → i18n → theme, all before the first render.
export const boot = () => {
  const context = readCentreContext()
  const centre = context.kind === 'ok' ? context.centre : null
  const language = resolveLanguage(centre?.defaultLanguage ?? null)
  return { context, language, i18n: initI18n(language), theme: createAppTheme(centre?.brand ?? null) }
}
