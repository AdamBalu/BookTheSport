import { styled } from '@mui/material/styles'

import { layout, px } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'

const { space } = mockupTokens

// Mockup .ad-upload: a dashed drop zone that is also the file picker.
export const DropZone = styled('label')(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  gap: theme.spacing(8),
  padding: theme.spacing(9, layout.card),
  borderRadius: tokens.space.radius,
  border: `${px(space.uploadBorder)} dashed ${theme.vars.palette.divider}`,
  cursor: 'pointer',
  transition: `background-color ${String(tokens.motion.state)}ms ${tokens.motion.ease}`,
  '&:hover, &[data-dragging="true"]': { backgroundColor: theme.vars.palette.accentTint },
  '&[aria-busy="true"]': { cursor: 'progress' },
  '&:has(input:focus-visible)': {
    outline: `${px(space.focusRing)} solid ${theme.vars.palette.accentInk}`,
    outlineOffset: px(space.focusRing),
  },
  '& > svg': { color: theme.vars.palette.text.secondary },
}))

export const HiddenFileInput = styled('input')({
  position: 'absolute',
  width: 1,
  height: 1,
  opacity: 0,
  overflow: 'hidden',
})
