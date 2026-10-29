import { styled } from '@mui/material/styles'

import { layout, px } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'

const { space, shadow } = mockupTokens

// Mockup .row: swatch, label and caption, verdict.
export const ColourRow = styled('div')(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
}))

const swatch = {
  flex: '0 0 auto',
  width: tokens.space.minTarget,
  height: tokens.space.minTarget,
  borderRadius: space.controlRadius,
  boxShadow: shadow.swatch,
} as const

// Mockup .swatch of a rejected attempt: a colour sample, nothing to click.
export const StaticSwatch = styled('span')(swatch)

// Mockup .swatch; the native colour input covers it, so the swatch is what opens the picker.
export const Swatch = styled('label')(({ theme }) => ({
  ...swatch,
  position: 'relative',
  cursor: 'pointer',
  '& input': {
    position: 'absolute',
    inset: 0,
    width: '100%',
    height: '100%',
    opacity: 0,
    cursor: 'pointer',
  },
  '&:has(input:focus-visible)': {
    outline: `${px(space.focusRing)} solid ${theme.vars.palette.accentInk}`,
    outlineOffset: px(space.focusRing),
  },
}))

export const SuggestionSwatch = styled('span')({
  flex: '0 0 auto',
  width: space.suggestionSwatch,
  height: space.suggestionSwatch,
  borderRadius: space.suggestionSwatchRadius,
  boxShadow: shadow.swatch,
})

export const Divider = styled('div')(({ theme }) => ({
  height: space.hairline,
  backgroundColor: theme.vars.palette.divider,
}))

// Mockup .cap.tnum: hex values and ratios line up.
export const Caption = styled('p')(({ theme }) => ({
  margin: 0,
  ...theme.typography.caption,
  color: theme.vars.palette.text.secondary,
  fontVariantNumeric: 'tabular-nums',
}))

export const GrowCaption = styled(Caption)({ flex: 1, minWidth: 0 })

export const WarningCaption = styled(Caption)(({ theme }) => ({ color: theme.vars.palette.warning.main }))

// The verdicts and the check's state are announced as they change (polite, never interrupting).
export const Announcements = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.gap),
  // Empty, it stays in the accessibility tree (a live region must exist before it speaks) but takes no gap.
  '&:empty': { marginTop: theme.spacing(-layout.gap) },
}))
