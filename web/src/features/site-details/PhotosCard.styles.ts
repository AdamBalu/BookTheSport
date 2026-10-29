import { ButtonBase, IconButton, Typography } from '@mui/material'
import { styled } from '@mui/material/styles'

import { layout, px } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'

const { space, editor } = mockupTokens
const PHOTO_ASPECT = '4 / 3'

// Mockup .ad-photos: three 4:3 tiles a gap apart.
export const PhotoGrid = styled('ul')(({ theme }) => ({
  display: 'grid',
  gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
  gap: theme.spacing(layout.gap),
  margin: 0,
  padding: 0,
  listStyle: 'none',
}))

// Mockup .ad-photo; a picked photo (tap-to-move) carries the accent ring, a dragged one fades.
export const Tile = styled('li')(({ theme }) => ({
  position: 'relative',
  aspectRatio: PHOTO_ASPECT,
  borderRadius: tokens.space.radius,
  overflow: 'hidden',
  transition: `opacity ${String(tokens.motion.state)}ms ${tokens.motion.ease}, box-shadow ${String(tokens.motion.state)}ms ${tokens.motion.ease}`,
  '&[data-dragging="true"]': { opacity: space.disabledOpacity },
  '&[data-picked="true"]': { boxShadow: `0 0 0 ${px(space.focusRing)} ${theme.vars.palette.accentInk}` },
}))

export const PhotoButton = styled(ButtonBase)(({ theme }) => ({
  position: 'absolute',
  inset: 0,
  cursor: 'grab',
  '& > img': { width: '100%', height: '100%', objectFit: 'cover', display: 'block' },
  '&.Mui-focusVisible': {
    outline: `${px(space.focusRing)} solid ${theme.vars.palette.accentInk}`,
    outlineOffset: px(-space.focusRing * 2),
  },
}))

export const RemoveButton = styled(IconButton)(({ theme }) => ({
  position: 'absolute',
  top: editor.photoInset,
  right: editor.photoInset,
  backgroundColor: theme.vars.palette.background.paper,
  boxShadow: theme.vars.palette.shadow.card,
  '&:hover': { backgroundColor: theme.vars.palette.accentTint },
}))

// Mockup .ad-photo .ord: the position as a small pill in the corner.
export const OrderBadge = styled('span')(({ theme }) => ({
  position: 'absolute',
  left: editor.photoOrderInset,
  bottom: editor.photoOrderInset,
  padding: theme.spacing(1, 4.5),
  borderRadius: px(space.badgeHeight),
  backgroundColor: theme.vars.palette.background.paper,
  boxShadow: theme.vars.palette.shadow.card,
  ...theme.typography.caption,
  fontWeight: mockupTokens.type.segment.weight,
  fontVariantNumeric: 'tabular-nums',
  color: theme.vars.palette.text.primary,
  pointerEvents: 'none',
}))

// Mockup .ad-photo-add: a dashed tile that is also the file picker and a drop target.
export const AddTile = styled('label')(({ theme }) => ({
  position: 'relative',
  aspectRatio: PHOTO_ASPECT,
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  justifyContent: 'center',
  gap: theme.spacing(3),
  borderRadius: tokens.space.radius,
  border: `${px(space.uploadBorder)} dashed ${theme.vars.palette.divider}`,
  color: theme.vars.palette.text.secondary,
  ...theme.typography.subtitle1,
  textAlign: 'center',
  cursor: 'pointer',
  transition: `background-color ${String(tokens.motion.state)}ms ${tokens.motion.ease}`,
  '&:hover, &[data-dragging="true"]': { backgroundColor: theme.vars.palette.accentTint },
  '&:has(input:focus-visible)': {
    outline: `${px(space.focusRing)} solid ${theme.vars.palette.accentInk}`,
    outlineOffset: px(space.focusRing),
  },
}))

export const UploadingTile = styled('li')({ aspectRatio: PHOTO_ASPECT, '& > *': { height: '100%' } })

export const PhotoCount = styled(Typography)({ fontVariantNumeric: 'tabular-nums' })

// Says where a moved photo went; read by screen readers only.
export const Announcement = styled('span')({
  position: 'absolute',
  width: 1,
  height: 1,
  overflow: 'hidden',
  clip: 'rect(0 0 0 0)',
  whiteSpace: 'nowrap',
})
