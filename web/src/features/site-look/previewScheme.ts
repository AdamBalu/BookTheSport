import { createAppTheme } from 'src/app/theme'

import type { FontPair, SchemePalettesDto } from 'src/api/model'

export type PreviewScheme = 'light' | 'dark'

// PreviewPhone renders its root with data-look-preview={scheme}; both the root and the scheme selector point there,
// so no preview variable ever lands on <html> (where the page's own .dark / .light class lives).
const PREVIEW_SELECTOR = '[data-look-preview="%s"]'

// Each preview phone gets its own variable prefix and root, so two schemes render side by side (design §9).
export const previewTheme = (scheme: PreviewScheme, palette: SchemePalettesDto, fontPair: FontPair) =>
  createAppTheme(
    { palette, fontPair },
    {
      scheme,
      cssVarPrefix: `pv-${scheme}`,
      rootSelector: PREVIEW_SELECTOR.replace('%s', scheme),
      colorSchemeSelector: PREVIEW_SELECTOR,
    },
  )
