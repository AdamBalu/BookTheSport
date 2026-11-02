import { styled } from '@mui/material/styles'

import { staggerChildren, trackHover } from 'src/app/motion'
import { layout, px } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'

const { space, optionBox } = mockupTokens

export const PopoverBody = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(1),
  padding: theme.spacing(3),
  minWidth: space.popoverMinWidth,
}))

// Mockup .pop[role=listbox] max-height: a long list scrolls inside, under the search that stays above it. `uncapped`
// is for a short list that is read whole (G-SP5).
export const PopoverList = styled('ul', { shouldForwardProp: (prop) => prop !== 'uncapped' })<{ uncapped: boolean }>(
  ({ theme, uncapped }) => ({
    position: 'relative',
    listStyle: 'none',
    margin: 0,
    padding: 0,
    display: 'flex',
    flexDirection: 'column',
    gap: theme.spacing(1),
    maxHeight: uncapped ? 'none' : space.listboxMaxHeight,
    overflowY: 'auto',
    outline: 'none',
    '& > li': { flexShrink: 0 },
  }),
)

export const SheetList = styled('ul', { shouldForwardProp: (prop) => prop !== 'settled' })<{ settled: boolean }>(
  ({ theme, settled }) => ({
    position: 'relative',
    listStyle: 'none',
    margin: 0,
    padding: 0,
    flex: '0 1 auto',
    minHeight: 0,
    overflowY: 'auto',
    backgroundColor: theme.vars.palette.background.paper,
    borderRadius: theme.shape.borderRadius,
    boxShadow: theme.vars.palette.shadow.card,
    outline: 'none',
    '& > li': {
      minHeight: space.listItemHeight,
      padding: theme.spacing(7, layout.card),
      gap: theme.spacing(6),
      borderRadius: 0,
    },
    '& > li + li': { borderTop: `${px(space.hairline)} solid ${theme.vars.palette.divider}` },
    '& > li:first-of-type': { borderTopLeftRadius: tokens.space.radius, borderTopRightRadius: tokens.space.radius },
    '& > li:last-of-type': {
      borderBottomLeftRadius: tokens.space.radius,
      borderBottomRightRadius: tokens.space.radius,
    },
    ...(settled ? {} : staggerChildren()),
  }),
)

export const Option = styled('li')(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
  minHeight: tokens.space.minTarget,
  padding: theme.spacing(2, 6),
  borderRadius: space.optionRadius,
  cursor: 'pointer',
  fontSize: px(tokens.type.label.size),
  ...trackHover('background-color'),
  '& .lead': { display: 'inline-flex', color: theme.vars.palette.text.secondary },
  '& .check': { color: theme.vars.palette.accentInk, visibility: 'hidden', flex: '0 0 auto' },
  '&:hover, &[data-active="true"]': { backgroundColor: theme.vars.palette.accentTint },
  '&[aria-selected="true"]': {
    fontWeight: tokens.type.label.weight,
    color: theme.vars.palette.accentStrong,
    backgroundColor: theme.vars.palette.accentTint,
    boxShadow: `inset 0 0 0 ${px(space.ring)} ${theme.vars.palette.accentInk}`,
    '& .check': { visibility: 'visible' },
  },
  '&[aria-disabled="true"]': {
    opacity: space.disabledOpacity,
    cursor: 'default',
    '&:hover': { backgroundColor: 'transparent' },
  },
}))

export const OptionLabel = styled('span', { shouldForwardProp: (prop) => prop !== 'muted' })<{ muted: boolean }>(
  ({ theme, muted }) => ({ flex: '1 1 auto', minWidth: 0, ...(muted && { color: theme.vars.palette.text.secondary }) }),
)

// A caption line under the label (mockup .item .cap), e.g. the font pairs' character.
export const OptionCaption = styled('span')(({ theme }) => ({
  display: 'block',
  ...theme.typography.caption,
  color: theme.vars.palette.text.secondary,
  fontWeight: 'normal',
}))

export const Reason = styled('span')(({ theme }) => ({
  ...theme.typography.caption,
  color: theme.vars.palette.text.secondary,
}))

export const Heading = styled('p')(({ theme }) => ({
  ...theme.typography.groupLabel,
  color: theme.vars.palette.text.secondary,
  margin: 0,
  padding: theme.spacing(4, 6, 2),
}))

export const SearchBox = styled('div')(({ theme }) => ({
  position: 'sticky',
  top: 0,
  zIndex: 1,
  backgroundColor: theme.vars.palette.raised,
  '& .MuiInputBase-root': {
    width: '100%',
    gap: theme.spacing(layout.gap / 2 + 1),
    backgroundColor: theme.vars.palette.background.default,
    boxShadow: 'none',
    color: theme.vars.palette.text.primary,
  },
  '& .MuiInputBase-root.Mui-focused': { backgroundColor: theme.vars.palette.background.paper },
  '& .MuiInputBase-root > svg': { color: theme.vars.palette.text.secondary },
}))

export const Empty = styled('p')(({ theme }) => ({
  ...theme.typography.caption,
  margin: 0,
  padding: theme.spacing(6),
}))

// Mockup .rcg-box: a multi-select option's checkbox, filled and ticked while chosen.
export const OptionBox = styled('span')(({ theme }) => ({
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  flex: '0 0 auto',
  width: optionBox.size,
  height: optionBox.size,
  borderRadius: optionBox.radius,
  boxShadow: `inset 0 0 0 ${px(space.ring)} ${theme.vars.palette.divider}`,
  '&& .check': { color: theme.vars.palette.primary.contrastText, fontSize: optionBox.icon },
  '[aria-selected="true"] &': { backgroundColor: theme.vars.palette.primary.main, boxShadow: 'none' },
}))
