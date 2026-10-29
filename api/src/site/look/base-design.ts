/**
 * The base design's colours the palette derives from: `docs/design-language.md` §7 (canvas, surface, accent, onAccent,
 * accentTint) plus the mockup's `accentStrong`. An e2e spec parses §7 and asserts equality, so this copy cannot drift.
 * `accentStrong` is deliberately not parity-checked: §7 does not define it; it is mockup-only (`--primary-strong` in
 * `docs/html/files/mockups.html`, mirrored as `mockupTokens.color.*.accentStrong` in `web/src/app/tokens.ts`).
 */
export const BASE_DESIGN = {
  light: {
    canvas: '#F7F9FB',
    surface: '#FFFFFF',
    accent: '#0F7C6E',
    onAccent: '#FFFFFF',
    accentTint: '#EEF7F5',
    accentStrong: '#0B5E54',
  },
  dark: {
    canvas: '#0E141A',
    surface: '#17202A',
    accent: '#35B3A1',
    onAccent: '#06201C',
    accentTint: '#13302D',
    accentStrong: '#7FD6C8',
  },
} as const
