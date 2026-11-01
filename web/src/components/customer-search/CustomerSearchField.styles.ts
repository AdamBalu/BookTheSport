import { InputBase, Popper } from '@mui/material'
import { keyframes, styled } from '@mui/material/styles'

import { motion, reducedMotionQuery, staggerChildren, trackHover } from 'src/app/motion'
import { layout, px } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'
import { StatusBadge } from 'src/components/StatusBadge'

const { customerSearch: cs, space, type } = mockupTokens

// Mockup .search-anchor: the field and the panel that floats under it. In a header row the field grows up to its cap;
// `block` is a form field's full width (mockup .dialog .search-anchor: max-width none, flex none).
export const Anchor = styled('div', { shouldForwardProp: (prop) => prop !== 'block' })<{ block: boolean }>(
  ({ theme, block }) => ({
    position: 'relative',
    flex: block ? 'none' : `1 1 ${px(cs.fieldMaxWidth)}`,
    maxWidth: block ? 'none' : cs.fieldMaxWidth,
    minWidth: 0,
    scrollMarginTop: theme.spacing(layout.section + layout.gap),
    [theme.breakpoints.down('md')]: { maxWidth: 'none' },
  }),
)

// onSurface: in a dialog the field takes the canvas fill (mockup .dialog .input).
export const SearchInput = styled(InputBase, { shouldForwardProp: (prop) => prop !== 'onSurface' })<{
  onSurface?: boolean
}>(({ theme, onSurface = false }) => ({
  width: '100%',
  gap: theme.spacing(layout.gap / 2),
  ...(onSurface && { backgroundColor: theme.vars.palette.background.default, boxShadow: 'none' }),
  '& > svg': { flexShrink: 0, color: theme.vars.palette.text.secondary },
}))

// Mockup .kbd: a key cap in the search field and the panel's key hints.
export const Kbd = styled('kbd')(({ theme }) => ({
  fontFamily: 'inherit',
  fontSize: type.groupLabel.size,
  fontWeight: type.groupLabel.weight,
  color: theme.vars.palette.text.secondary,
  backgroundColor: theme.vars.palette.background.default,
  borderRadius: cs.kbdRadius,
  padding: theme.spacing(1, 3.5),
}))

// The anchor sets it to the visible height when the browser reports one.
export const VIEWPORT_HEIGHT_VAR = '--customer-search-viewport-height'
// The popper sets it to the room the window leaves beside the field.
export const PANEL_ROOM_VAR = '--customer-search-panel-room'

// Portalled to the body, so that no dialog body clips it. It follows the field; a field scrolled out of a dialog's body
// takes its panel out of sight with it.
export const PanelPopper = styled(Popper)(({ theme }) => ({
  zIndex: theme.zIndex.modal,
  // Clipped, not `visibility: hidden`: the row the field's aria-activedescendant names stays in the accessibility tree.
  '&[data-popper-reference-hidden]': { clipPath: 'inset(100%)' },
}))

// Mockup .pop.search-pop: floats over the page, never pushes it. The hits scroll inside; "Nový zákazník" stays in view.
// On a phone it stays in the field's own flow, where the dialog scrolls the field to the top above the keyboard.
export const Panel = styled('div', { shouldForwardProp: (prop) => prop !== 'floating' })<{ floating: boolean }>(
  ({ theme, floating }) => ({
    ...(floating
      ? { position: 'relative', maxHeight: `var(${PANEL_ROOM_VAR})` }
      : {
          position: 'absolute',
          top: `calc(100% + ${px(cs.panelOffset)})`,
          left: 0,
          right: 0,
          zIndex: theme.zIndex.modal - 1,
          maxHeight: `max(${px(cs.panelMinHeight)}, calc(var(${VIEWPORT_HEIGHT_VAR}, 100dvh) - ${px(cs.panelViewportReservePhone)}))`,
        }),
    display: 'flex',
    flexDirection: 'column',
    padding: theme.spacing(3),
    backgroundColor: theme.vars.palette.raised,
    borderRadius: tokens.space.radius,
    boxShadow: theme.vars.palette.shadow.raised,
    overflow: 'hidden',
  }),
)

const busy = keyframes`from { transform: translateX(-100%); } to { transform: translateX(250%); }`

// Mockup .cs-busy: the thin progress line over the previous rows while a later keystroke loads.
export const BusyLine = styled('span')(({ theme }) => ({
  position: 'absolute',
  left: cs.busyInset,
  right: cs.busyInset,
  top: 0,
  height: cs.busyHeight,
  borderRadius: cs.busyHeight / 2,
  overflow: 'hidden',
  backgroundColor: theme.vars.palette.accentTint,
  '&::after': {
    content: '""',
    position: 'absolute',
    inset: 0,
    width: '40%',
    backgroundColor: theme.vars.palette.primary.main,
    animation: `${busy} ${String(motion.enter * cs.busyTurns)}ms ${motion.ease} infinite`,
  },
  [`@media ${reducedMotionQuery}`]: { '&::after': { animation: 'none', width: '100%', opacity: 0.5 } },
}))

// While the rows rise into place they overhang the area, which must not flash a scrollbar.
export const ScrollArea = styled('div', { shouldForwardProp: (prop) => prop !== 'settled' })<{ settled: boolean }>(
  ({ settled }) => ({
    flex: '1 1 auto',
    minHeight: 0,
    overflowX: 'hidden',
    overflowY: settled ? 'auto' : 'hidden',
    overscrollBehavior: 'contain',
  }),
)

export const Rows = styled('div', { shouldForwardProp: (prop) => prop !== 'stagger' })<{ stagger: boolean }>(
  ({ theme, stagger }) => ({
    display: 'flex',
    flexDirection: 'column',
    gap: theme.spacing(1),
    ...(stagger && staggerChildren()),
  }),
)

// Mockup .list .item.tap in the panel; .rc-active is the keyboard (or pointer) highlight.
export const Row = styled('div')(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  gap: theme.spacing(6),
  minHeight: space.listItemHeight,
  padding: theme.spacing(7, layout.card),
  borderRadius: cs.rowRadius,
  cursor: 'pointer',
  ...trackHover('background-color'),
  '&:hover': { backgroundColor: theme.vars.palette.accentTint },
  '&[data-active="true"]': {
    backgroundColor: theme.vars.palette.accentTint,
    boxShadow: `inset 0 0 0 ${px(space.ring)} ${theme.vars.palette.accentInk}`,
  },
  '& > .chevron': { flex: '0 0 auto', color: theme.vars.palette.text.secondary },
}))

export const RowText = styled('div')({ flex: '1 1 auto', minWidth: 0 })

export const RowName = styled('p')(({ theme }) => ({
  margin: 0,
  ...theme.typography.subtitle1,
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
}))

export const RowLine = styled('p')(({ theme }) => ({
  margin: 0,
  ...theme.typography.caption,
  color: theme.vars.palette.text.secondary,
  fontVariantNumeric: 'tabular-nums',
  overflowWrap: 'anywhere',
}))

// Mockup .rc-hl: the part of the name the query matched.
export const Hit = styled('mark')(({ theme }) => ({
  color: theme.vars.palette.accentStrong,
  backgroundColor: theme.vars.palette.accentTint,
  borderRadius: cs.highlightRadius,
  padding: theme.spacing(0, 0.5),
}))

export const Badges = styled('div')(({ theme }) => ({
  display: 'flex',
  flexWrap: 'wrap',
  gap: theme.spacing(3),
  marginTop: theme.spacing(3),
}))

// Mockup .b-neutral keeps a divider ring on the paper panel.
export const OutlinedBadge = styled(StatusBadge)(({ theme }) => ({
  boxShadow: `inset 0 0 0 ${px(space.hairline)} ${theme.vars.palette.divider}`,
}))

export const Footer = styled('div')(({ theme }) => ({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: theme.spacing(layout.gap),
  padding: theme.spacing(5, 6, 3),
  ...theme.typography.caption,
  color: theme.vars.palette.text.secondary,
  fontVariantNumeric: 'tabular-nums',
  '& .keys': { display: 'flex', alignItems: 'center', gap: theme.spacing(3) },
  '& .keys > kbd + kbd': { marginLeft: 0 },
  [theme.breakpoints.down('md')]: { '& .keys': { display: 'none' } },
}))

// Mockup .cs-none: the one line of an empty or failed search.
export const Message = styled('div')(({ theme }) => ({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: theme.spacing(5),
  padding: theme.spacing(7, 6),
}))

// Mockup .opt.cs-opt-active "Nový zákazník".
export const NewRow = styled(Row)(({ theme }) => ({
  minHeight: tokens.space.minTarget,
  padding: theme.spacing(2, 6),
  color: theme.vars.palette.accentInk,
  fontWeight: tokens.type.label.weight,
  '& > svg': { color: theme.vars.palette.accentInk },
  '& > .caption': { ...theme.typography.caption, color: theme.vars.palette.text.secondary, fontWeight: 'normal' },
}))

export const Divider = styled('hr')(({ theme }) => ({
  margin: theme.spacing(1, 0),
  border: 0,
  borderTop: `${px(space.hairline)} solid ${theme.vars.palette.divider}`,
}))

export const SkeletonText = styled('div')(({ theme }) => ({
  flex: '1 1 auto',
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(4),
  '& > :first-of-type': { width: cs.skeletonName },
  '& > :last-of-type': { width: cs.skeletonLine },
}))
