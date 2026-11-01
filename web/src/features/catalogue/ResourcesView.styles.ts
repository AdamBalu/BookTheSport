import { ButtonBase } from '@mui/material'
import { styled } from '@mui/material/styles'

import { trackHover } from 'src/app/motion'
import { layout, px } from 'src/app/theme'
import { mockupTokens } from 'src/app/tokens'
import { ListRow, ListRowButton } from 'src/components/ListSurface.styles'
import { Chips } from 'src/components/PillChip.styles'

const { space } = mockupTokens

// Mockup .empty with a .cap: the centred note of a card with nothing in it yet.
export const EmptyNote = styled('p')(({ theme }) => ({
  margin: 0,
  padding: theme.spacing(14, 8),
  textAlign: 'center',
  ...theme.typography.caption,
  color: theme.vars.palette.text.secondary,
}))

// Mockup .list .item holding a toggle: the row's text and price open the dialog, the switch beside them applies.
export const ToggleRow = styled(ListRow)(({ theme }) => ({ padding: theme.spacing(0, 2, 0, 0), gap: 0 }))

export const RowButton = styled(ButtonBase)(({ theme }) => ({
  flex: 1,
  minWidth: 0,
  minHeight: space.listItemHeight,
  justifyContent: 'flex-start',
  gap: theme.spacing(6),
  padding: theme.spacing(7, layout.card),
  textAlign: 'left',
  ...trackHover('background-color'),
  '&:hover': { backgroundColor: theme.vars.palette.accentTint },
  '& > svg': { flexShrink: 0 },
  '&.Mui-focusVisible': {
    outline: `${px(space.focusRing)} solid ${theme.vars.palette.accentInk}`,
    outlineOffset: px(-space.focusRing * 2),
  },
}))

export const Badges = styled('span')(({ theme }) => ({
  display: 'inline-flex',
  flexWrap: 'wrap',
  gap: theme.spacing(3),
}))

// The offered lengths wrap onto a second line when a 15-minute slot gives many.
export const LengthChips = styled(Chips)({ flexWrap: 'wrap' })

// Mockup .row.wrap: "Výchozí zobrazení" with the segment at its end, wrapping under it when narrow.
export const DefaultModeRow = styled('div')(({ theme }) => ({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
  '& > span:first-of-type': { flex: 1 },
}))

// Mockup .list .item.tap: the leading icon in the text colour, the chevron muted; an archived row is muted whole.
export const ItemButton = styled(ListRowButton, { shouldForwardProp: (prop) => prop !== 'archived' })<{
  archived?: boolean
}>(({ theme, archived = false }) => ({
  '& > svg:first-of-type': { color: archived ? theme.vars.palette.text.secondary : theme.vars.palette.text.primary },
  ...(archived && { '& .MuiTypography-subtitle1': { color: theme.vars.palette.text.secondary } }),
}))

// Mockup .stack (gap 6 px): the two season days and the note under them.
export const SeasonFields = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(3),
}))
