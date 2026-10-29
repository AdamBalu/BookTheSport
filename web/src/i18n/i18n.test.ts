import { initI18n } from './i18n'
import cs from './locales/cs/translation.json'
import en from './locales/en/translation.json'

const PLURAL_SUFFIX = /_(zero|one|two|few|many|other)$/

const keys = (tree: object, prefix = ''): string[] =>
  Object.entries(tree).flatMap(([key, value]) =>
    typeof value === 'object' && value !== null ? keys(value as object, `${prefix}${key}.`) : [`${prefix}${key}`],
  )

const baseKeys = (tree: object) => [...new Set(keys(tree).map((key) => key.replace(PLURAL_SUFFIX, '')))].sort()

describe('initI18n', () => {
  it('ships the same keys in Czech and English', () => {
    expect(baseKeys(cs)).toEqual(baseKeys(en))
  })

  it('initialises synchronously in the requested language', () => {
    expect(initI18n('cs').t('components.date.apply')).toBe('Použít')
    expect(initI18n('en').t('components.date.apply')).toBe('Apply')
  })

  it('uses the Czech plural forms', () => {
    const t = initI18n('cs').t
    expect(t('components.date.days', { count: 1 })).toBe('1 den')
    expect(t('components.date.days', { count: 3 })).toBe('3 dny')
    expect(t('components.date.days', { count: 7 })).toBe('7 dní')
  })
})
