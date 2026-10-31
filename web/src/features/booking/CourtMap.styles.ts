import { Popper } from '@mui/material'
import { styled } from '@mui/material/styles'

import { enterAnimation, motion, trackHover } from 'src/app/motion'
import { focusRing, layout, px } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'
import { PaperButton } from 'src/components/PaperButton'

import { COURT_LIT } from './courtHighlight'

import type { CourtSurface } from 'src/api/model'

const { courtMap, space, type } = mockupTokens
const { plan } = courtMap

export const TILE_COLUMNS = '--court-tile-columns'

// Mockup .cm-btn: as tall as the mode toggle beside it.
export const MapButton = styled(PaperButton)(({ theme }) => ({
  flex: 'none',
  height: courtMap.buttonHeight,
  minHeight: tokens.space.minTarget,
  padding: theme.spacing(0, 8),
  gap: theme.spacing(3),
  fontSize: tokens.type.label.size,
  fontWeight: tokens.type.label.weight,
  whiteSpace: 'nowrap',
  '& .MuiButton-startIcon': { margin: 0 },
}))

export const PanelPopper = styled(Popper)({ zIndex: courtMap.layer })

// Mockup .cm-pop: raised, and scrolling inside itself when the viewport is shorter than the map.
export const Panel = styled('div')(({ theme }) => ({
  width: courtMap.panelWidth,
  maxWidth: `calc(100vw - ${px(courtMap.panelEdge * 2)})`,
  maxHeight: `calc(100dvh - ${px(courtMap.panelEdge * 2)})`,
  overflowY: 'auto',
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.gap),
  padding: theme.spacing(8),
  borderRadius: courtMap.panelRadius,
  backgroundColor: theme.vars.palette.raised,
  boxShadow: theme.vars.palette.shadow.raised,
  ...enterAnimation(motion.rise),
}))

export const PanelHead = styled('div')(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: theme.spacing(4),
  minHeight: tokens.space.minTarget,
}))

export const PanelActions = styled('div')(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  gap: theme.spacing(2),
}))

// Mockup .cm-clear: a small text action.
export const ClearButton = styled('button')(({ theme }) => ({
  flex: 'none',
  minHeight: tokens.space.minTarget,
  padding: theme.spacing(0, 4),
  border: 'none',
  borderRadius: courtMap.rowRadius,
  backgroundColor: 'transparent',
  fontFamily: 'inherit',
  fontSize: theme.typography.caption.fontSize,
  fontWeight: type.segment.weight,
  color: theme.vars.palette.accentInk,
  cursor: 'pointer',
  whiteSpace: 'nowrap',
  ...focusRing(theme),
}))

export const SheetClear = styled(ClearButton)({ alignSelf: 'flex-end' })

export const MapBody = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.gap),
}))

export const Group = styled('section')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(4),
}))

// Mockup .cm-head.
export const GroupHead = styled('h3')(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  gap: theme.spacing(3),
  margin: 0,
  ...theme.typography.caption,
  fontWeight: type.segment.weight,
  color: theme.vars.palette.text.secondary,
  '& svg': { fontSize: space.attributeIcon },
}))

export const Tiles = styled('div')(({ theme }) => ({
  display: 'grid',
  gridTemplateColumns: `repeat(var(${TILE_COLUMNS}, ${String(courtMap.columns)}), minmax(0, 1fr))`,
  gap: theme.spacing(4),
}))

// Mockup .cm-tile: a plain button, its ring set from outside through COURT_LIT so a highlight re-renders nothing.
export const Tile = styled('button')(({ theme }) => ({
  position: 'relative',
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(3),
  minWidth: 0,
  minHeight: courtMap.tileMinHeight,
  padding: theme.spacing(3, 3, 4),
  border: 'none',
  borderRadius: courtMap.tileRadius,
  backgroundColor: 'transparent',
  boxShadow: `inset 0 0 0 ${px(space.hairline)} ${theme.vars.palette.divider}`,
  fontFamily: 'inherit',
  textAlign: 'left',
  color: theme.vars.palette.text.primary,
  cursor: 'pointer',
  outline: `${px(space.focusRing)} solid var(${COURT_LIT}, transparent)`,
  outlineOffset: px(space.hairline),
  ...trackHover('background-color'),
  '&:hover, &[aria-pressed="true"]': { backgroundColor: theme.vars.palette.accentTint },
  '&[aria-pressed="true"]': { boxShadow: `inset 0 0 0 ${px(space.focusRing)} ${theme.vars.palette.primary.main}` },
  ...focusRing(theme),
}))

// Mockup .cm-court: the surface's colour with a court's white lines; it stands for no real position.
export const Plan = styled('span', { shouldForwardProp: (prop) => prop !== 'surface' })<{
  surface: CourtSurface | null
}>(({ theme, surface }) => ({
  position: 'relative',
  display: 'block',
  height: plan.height,
  borderRadius: plan.radius,
  backgroundColor: theme.vars.palette.courtSurface[surface ?? 'none'],
  '&::before': {
    content: '""',
    position: 'absolute',
    inset: `${px(plan.insetY)} ${px(plan.insetX)}`,
    border: `${px(space.ring)} solid ${theme.vars.palette.courtSurface.line}`,
    borderRadius: plan.cornerRadius,
  },
  '&::after': {
    content: '""',
    position: 'absolute',
    top: plan.insetY,
    bottom: plan.insetY,
    left: '50%',
    width: space.ring,
    marginLeft: -space.ring / 2,
    backgroundColor: theme.vars.palette.courtSurface.line,
  },
}))

// Mockup .cm-check: a pick is more than its colour.
export const TileCheck = styled('span')(({ theme }) => ({
  position: 'absolute',
  top: courtMap.checkInset,
  right: courtMap.checkInset,
  width: courtMap.checkSize,
  height: courtMap.checkSize,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  borderRadius: '50%',
  backgroundColor: theme.vars.palette.primary.main,
  color: theme.vars.palette.primary.contrastText,
  '& svg': { fontSize: mockupTokens.booking.timeCheck },
}))

export const TileName = styled('span')(({ theme }) => ({
  padding: theme.spacing(0, 2),
  fontSize: tokens.type.label.size,
  fontWeight: tokens.type.label.weight,
  lineHeight: 1.2,
  overflowWrap: 'anywhere',
}))

export const TileSurface = styled('span')(({ theme }) => ({
  padding: theme.spacing(0, 2),
  ...theme.typography.caption,
  lineHeight: 1.2,
  color: theme.vars.palette.text.secondary,
  overflowWrap: 'anywhere',
}))
