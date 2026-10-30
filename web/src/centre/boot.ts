import { DEFAULT_FONT_PAIR } from 'src/app/fontPairs'
import { createAppTheme } from 'src/app/theme'
import { initI18n } from 'src/i18n/i18n'
import { resolveLanguage } from 'src/i18n/language'

import { type CentreContextResult, readCentreContext } from './centreContext'

import type { CentreContextDto } from 'src/api/model'

export type BootContext = CentreContextResult | { kind: 'suspended'; centre: CentreContextDto }

// A suspended centre (PLT-2) keeps its look and language but never reaches the app; its api answers 503.
const toBootContext = (context: CentreContextResult): BootContext =>
  context.kind === 'ok' && context.centre.suspended ? { kind: 'suspended', centre: context.centre } : context

// Boot order (ADR-0011): centre context → language → i18n → theme → fonts, all before the first render.
export const boot = () => {
  const context = toBootContext(readCentreContext())
  const centre = context.kind === 'ok' || context.kind === 'suspended' ? context.centre : null
  const language = resolveLanguage(centre?.defaultLanguage ?? null)
  const look = centre?.look ?? null
  return {
    context,
    language,
    i18n: initI18n(language),
    theme: createAppTheme(look),
    fontPair: look?.fontPair ?? DEFAULT_FONT_PAIR,
  }
}
