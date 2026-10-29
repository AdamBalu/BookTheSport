import { tokens } from 'src/app/tokens'
import { jihCentre, severCentre } from 'src/test/fixtures/centre-context'

import { boot } from './boot'

const bootWith = (centre: unknown) => {
  Object.assign(window, { __CENTRE_CONTEXT__: centre })
  return boot()
}

describe('boot', () => {
  afterEach(() => {
    Reflect.deleteProperty(window, '__CENTRE_CONTEXT__')
    window.localStorage.clear()
  })

  it('builds each centre in its own design', () => {
    const jih = bootWith(jihCentre)
    const sever = bootWith(severCentre)

    expect(jih.theme.colorSchemes.light?.palette.primary.main).toBe(jihCentre.brand?.accent)
    expect(sever.theme.colorSchemes.light?.palette.primary.main).toBe(severCentre.brand?.accent)
  })

  it("starts in the centre's language unless the user chose another one", () => {
    expect(bootWith(jihCentre).i18n.language).toBe('cs')
    expect(bootWith(severCentre).i18n.language).toBe('en')

    window.localStorage.setItem('bts-language', 'en')
    const overridden = bootWith(jihCentre)
    expect(overridden.language).toBe('en')
    expect(overridden.i18n.t('centre.notFound.title')).toBe('Centre not found')
  })

  it('boots the base design when no centre resolved', () => {
    const { context, theme } = bootWith(null)

    expect(context.kind).toBe('notFound')
    expect(theme.colorSchemes.light?.palette.primary.main).toBe(tokens.color.light.accent)
  })
})
