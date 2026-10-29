import { mockupTokens, tokens } from './tokens'

import type { SchemePalettesDto } from 'src/api/model'

const { light, dark } = tokens.color

export const basePalette: SchemePalettesDto = {
  light: {
    accent: light.accent,
    onAccent: light.onAccent,
    accentTint: light.accentTint,
    accentStrong: mockupTokens.color.light.accentStrong,
    accentInk: light.accent,
    secondary: light.text,
    onSecondary: light.onAccent,
  },
  dark: {
    accent: dark.accent,
    onAccent: dark.onAccent,
    accentTint: dark.accentTint,
    accentStrong: mockupTokens.color.dark.accentStrong,
    accentInk: dark.accent,
    secondary: light.text,
    onSecondary: light.onAccent,
  },
}
