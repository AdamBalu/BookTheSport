import { createAppTheme } from 'src/app/theme'

import type { FontPair, SchemePalettesDto } from 'src/api/model'

export type PreviewScheme = 'light' | 'dark'

// PreviewPhone renders its root with data-look-preview={scheme}.
const previewRoot = (scheme: PreviewScheme) => `[data-look-preview="${scheme}"]`

// Each preview phone gets its own variable prefix and root, so two schemes render side by side (design §9).
export const previewTheme = (scheme: PreviewScheme, palette: SchemePalettesDto, fontPair: FontPair) =>
  createAppTheme({ palette, fontPair }, { scheme, cssVarPrefix: `pv-${scheme}`, rootSelector: previewRoot(scheme) })
