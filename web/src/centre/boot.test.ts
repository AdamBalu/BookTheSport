import { tokens } from 'src/app/tokens'
import { jihCentre, preliveCentre, severCentre, zapadCentre } from 'src/test/fixtures/centre-context'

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

    expect(jih.theme.colorSchemes.light?.palette.primary.main).toBe(jihCentre.look?.palette.light.accent)
    expect(sever.theme.colorSchemes.light?.palette.primary.main).toBe(severCentre.look?.palette.light.accent)
    expect(sever.theme.colorSchemes.dark?.palette.accentInk).toBe(severCentre.look?.palette.dark.accentInk)
    expect(jih.fontPair).toBe('manrope')
    expect(sever.fontPair).toBe('outfit_inter')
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
    const { context, theme, fontPair } = bootWith(null)

    expect(context.kind).toBe('notFound')
    expect(fontPair).toBe('manrope')
    expect(theme.colorSchemes.light?.palette.primary.main).toBe(tokens.color.light.accent)
  })

  it("stops a suspended centre before the app, in the centre's own look and language", () => {
    const { context, theme, language } = bootWith(zapadCentre)

    expect(context).toEqual({ kind: 'suspended', centre: zapadCentre })
    expect(theme.colorSchemes.light?.palette.primary.main).toBe('#B4532A')
    expect(language).toBe('cs')
  })

  it('boots the app for a centre before opening, so its staff reach their screens', () => {
    expect(bootWith(preliveCentre).context).toEqual({ kind: 'ok', centre: preliveCentre })
  })

  it('boots the app for a centre that is not suspended', () => {
    expect(bootWith(jihCentre).context).toEqual({ kind: 'ok', centre: jihCentre })
  })
})
