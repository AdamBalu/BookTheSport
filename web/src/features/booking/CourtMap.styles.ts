import { ButtonBase, Popper, Skeleton } from '@mui/material'
import { styled } from '@mui/material/styles'

import { enterAnimation, fadeEnter, markFade, motion, ms, pressable, reducedMotionQuery } from 'src/app/motion'
import { focusRing, layout, px } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'
import { PaperButton } from 'src/components/PaperButton'

import { COURT_LIT_FILL } from './courtHighlight'

import type { CourtSurface } from 'src/api/model'

const { calendar, courtMap, space, type } = mockupTokens
const { plan } = courtMap

const TILE_COLUMNS = '--court-tile-columns'
const TILE_MIN_HEIGHT = '--court-tile-min-height'
const PLAN_HEIGHT = '--court-plan-height'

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

// Mockup .cm-win, .cm-fab: one surface at the bottom right, under dialogs and above the page, that takes the measured size
// of what it holds. The content keeps its own size meanwhile and is revealed from the corner.
export const MapFloat = styled('div')(({ theme }) => ({
  position: 'fixed',
  right: courtMap.windowEdge,
  bottom: courtMap.windowEdge,
  zIndex: courtMap.layer,
  display: 'flex',
  justifyContent: 'flex-end',
  alignItems: 'flex-end',
  overflow: 'hidden',
  borderRadius: courtMap.panelRadius,
  backgroundColor: theme.vars.palette.primary.main,
  boxShadow: theme.vars.palette.shadow.raised,
  transition: ['width', 'height', 'background-color']
    .map((property) => `${property} ${ms(courtMap.windowMorph)} ${motion.ease}`)
    .join(', '),
  '&[data-open="true"]': { backgroundColor: theme.vars.palette.raised },
  [`@media ${reducedMotionQuery}`]: { transition: 'none' },
}))

export const MapContent = styled('div')({ flex: 'none' })

export const MapWindow = styled('section')(({ theme }) => ({
  [TILE_COLUMNS]: courtMap.windowColumns,
  [TILE_MIN_HEIGHT]: px(courtMap.windowTileMinHeight),
  [PLAN_HEIGHT]: px(courtMap.windowPlanHeight),
  display: 'flex',
  flexDirection: 'column',
  width: courtMap.windowWidth,
  maxHeight: `min(${px(courtMap.windowMaxHeight)}, calc(100dvh - ${px(courtMap.windowTopGap)}))`,
  padding: theme.spacing(2, 6, 6),
  ...fadeEnter(courtMap.windowMorph),
}))

export const MapHead = styled(PanelHead)({ flex: 'none' })

export const MapActions = styled(PanelActions)({ gap: 0 })

// The surface clips, so its focus ring goes inside, in the colour of the label.
export const MapFab = styled(ButtonBase)(({ theme }) => ({
  gap: theme.spacing(5),
  height: courtMap.fabHeight,
  padding: theme.spacing(0, 12),
  fontSize: px(calendar.floatActionFont),
  fontWeight: type.segment.weight,
  whiteSpace: 'nowrap',
  color: theme.vars.palette.primary.contrastText,
  backgroundColor: theme.vars.palette.primary.main,
  ...pressable(),
  ...fadeEnter(courtMap.windowMorph),
  // Towards its own label, which keeps the contrast whatever the centre's accent; primary.dark loses it on a yellow one.
  '&:hover': {
    backgroundColor: `color-mix(in srgb, ${theme.vars.palette.primary.main}, ${theme.vars.palette.primary.contrastText} ${String(courtMap.fabHoverMix)}%)`,
  },
  '& svg': { fontSize: courtMap.fabIcon },
  '&.Mui-focusVisible, &:focus-visible': {
    outline: `${px(space.focusRing)} solid ${theme.vars.palette.primary.contrastText}`,
    outlineOffset: px(-space.focusRing * 2),
    borderRadius: courtMap.panelRadius,
  },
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

export const TileSkeleton = styled(Skeleton)({
  height: `var(${TILE_MIN_HEIGHT}, ${px(courtMap.tileMinHeight)})`,
})

export const Tiles = styled('div')(({ theme }) => ({
  display: 'grid',
  gridTemplateColumns: `repeat(var(${TILE_COLUMNS}, ${String(courtMap.columns)}), minmax(0, 1fr))`,
  gap: theme.spacing(4),
}))

// Mockup .cm-tile: a plain button, its tint set from outside through COURT_LIT_FILL so a highlight re-renders nothing.
export const Tile = styled('button')(({ theme }) => ({
  position: 'relative',
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(3),
  minWidth: 0,
  minHeight: `var(${TILE_MIN_HEIGHT}, ${px(courtMap.tileMinHeight)})`,
  padding: theme.spacing(3, 3, 4),
  border: 'none',
  borderRadius: courtMap.tileRadius,
  backgroundColor: `var(${COURT_LIT_FILL}, transparent)`,
  boxShadow: `inset 0 0 0 ${px(space.hairline)} ${theme.vars.palette.divider}`,
  fontFamily: 'inherit',
  textAlign: 'left',
  color: theme.vars.palette.text.primary,
  cursor: 'pointer',
  ...markFade('background-color, box-shadow'),
  '&:hover, &[aria-pressed="true"]': { backgroundColor: theme.vars.palette.accentTint },
  '&[aria-pressed="true"]': { boxShadow: `inset 0 0 0 ${px(space.focusRing)} ${theme.vars.palette.primary.main}` },
  ...focusRing(theme),
}))

// Mockup .cm-court: the surface's colour around the drawing; pale ground takes darker lines. It stands for no real position.
export const Plan = styled('span', { shouldForwardProp: (prop) => prop !== 'surface' })<{
  surface: CourtSurface | null
}>(({ theme, surface }) => {
  const { courtSurface } = theme.vars.palette
  return {
    display: 'flex',
    justifyContent: 'center',
    height: `var(${PLAN_HEIGHT}, ${px(plan.height)})`,
    borderRadius: plan.radius,
    backgroundColor: courtSurface[surface ?? 'none'],
    color:
      surface === null || surface === 'other'
        ? courtSurface.linePale
        : surface === 'sand'
          ? courtSurface.lineSand
          : courtSurface.line,
  }
})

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
