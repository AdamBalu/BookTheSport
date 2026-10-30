import { IconButton } from '@mui/material'
import { styled, type Theme } from '@mui/material/styles'

import { TOAST_FLOOR } from 'src/components/toastFloor'

import { enterAnimation, motion } from './motion'
import { layout } from './theme'
import { mockupTokens, tokens } from './tokens'

import type { VariantType } from 'notistack'

// Mockup .toast.ok / .err / .warn / .info: the status tint fills the toast, only the icon takes the status colour.
const tone = (theme: Theme, variant: VariantType) => {
  const { palette } = theme.vars
  const tones = {
    default: { fill: palette.background.paper, icon: palette.text.primary },
    success: { fill: palette.successTint, icon: palette.accentStrong },
    error: { fill: palette.dangerTint, icon: palette.error.main },
    warning: { fill: palette.warningTint, icon: palette.warning.main },
    info: { fill: palette.accentTint, icon: palette.accentStrong },
  } satisfies Record<VariantType, { fill: string; icon: string }>
  return tones[variant]
}

export const ToastSurface = styled('div', {
  shouldForwardProp: (prop) => prop !== 'variant' && prop !== 'closable',
})<{ variant: VariantType; closable: boolean }>(({ theme, variant, closable }) => ({
  display: 'flex',
  alignItems: 'center',
  gap: theme.spacing(6),
  width: '100%',
  padding: theme.spacing(6, closable ? 2 : layout.card, 6, layout.card),
  borderRadius: tokens.space.radius,
  backgroundColor: tone(theme, variant).fill,
  color: theme.vars.palette.text.primary,
  boxShadow: theme.vars.palette.shadow.popover,
  fontFamily: theme.typography.fontFamily,
  ...theme.typography.subtitle1,
  '& > svg': { flex: '0 0 auto', color: tone(theme, variant).icon },
  [theme.breakpoints.up('sm')]: {
    width: 'auto',
    minWidth: mockupTokens.toast.minWidth,
    maxWidth: mockupTokens.toast.maxWidth,
  },
  ...enterAnimation(motion.surfaceRise),
}))

export const ToastMessage = styled('p')({ flex: 1, minWidth: 0, margin: 0, overflowWrap: 'anywhere' })

// Mockup .toast .icon-btn: muted until hovered; the negative margin keeps the 44 px target from growing the toast.
export const ToastCloseButton = styled(IconButton)(({ theme }) => ({
  flex: '0 0 auto',
  margin: theme.spacing(-5, 0),
  color: theme.vars.palette.text.secondary,
  '&:hover': { backgroundColor: theme.vars.palette.stripe, color: theme.vars.palette.text.primary },
}))

const edge = (theme: Theme, gap: number) =>
  `calc(max(${theme.spacing(gap)}, var(${TOAST_FLOOR}, 0px) + ${theme.spacing(6)}) - ${theme.spacing(2)})`

// Mockup .toast-layer: bottom left 20 px from the window edge on a desktop, full width inside the 16 px gutter on a
// phone, 12 px above a floor (a sheet's footer, the tab bar); the newest nearest the edge, 8 px apart. The doubled
// class outranks notistack's own container styles.
export const toastContainer = (theme: Theme) => ({
  '.notistack-SnackbarContainer.notistack-SnackbarContainer': {
    flexDirection: 'column',
    left: theme.spacing(layout.section),
    bottom: edge(theme, layout.section),
    '& .notistack-CollapseWrapper': { padding: theme.spacing(2, 0) },
    [theme.breakpoints.down('sm')]: {
      left: theme.spacing(layout.card),
      right: theme.spacing(layout.card),
      width: 'auto',
      maxWidth: 'none',
      bottom: edge(theme, layout.card),
    },
  },
})
