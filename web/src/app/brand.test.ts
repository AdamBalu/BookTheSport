import { contrastRatio, relativeLuminance } from 'src/utils/color'

import { deriveBrand } from './brand'
import { mockupTokens, tokens } from './tokens'

const AA_TEXT = 4.5

describe('deriveBrand', () => {
  it.each(['light', 'dark'] as const)('returns the %s tokens verbatim for the base accent', (mode) => {
    const scheme = deriveBrand(tokens.color.light.accent)[mode]
    const { accent, onAccent, accentTint } = tokens.color[mode]

    expect(scheme).toEqual({ accent, onAccent, accentTint, accentStrong: mockupTokens.color[mode].accentStrong })
  })

  it.each(['#1D4ED8', '#B91C1C', '#FACC15', '#7C3AED', '#808080', '#E0457B', '#2E86C1', '#FF0000', '#7A7A7A'])(
    'derives a readable palette for %s',
    (accent) => {
      const { light, dark } = deriveBrand(accent)

      expect(light.accent).toBe(accent)
      expect(relativeLuminance(dark.accent)).toBeGreaterThan(relativeLuminance(light.accent))
      expect(contrastRatio(light.accent, light.onAccent)).toBeGreaterThanOrEqual(AA_TEXT)
      expect(contrastRatio(dark.accent, dark.onAccent)).toBeGreaterThanOrEqual(AA_TEXT)
    },
  )

  it.each(['red', '#fff', '#0F7C6E;}', ''])('falls back to the base palette for the invalid colour %j', (accent) => {
    expect(deriveBrand(accent)).toEqual(deriveBrand(tokens.color.light.accent))
  })
})
