import { styled } from '@mui/material/styles'

import { layout, px } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'

// Mockup .list .item with align-items:flex-start: the icon, the holding's lines, its figure and its ⋯.
export const HoldingItem = styled('div')(({ theme }) => ({
  display: 'flex',
  alignItems: 'flex-start',
  gap: theme.spacing(6),
  minHeight: mockupTokens.space.listItemHeight,
  padding: theme.spacing(7, layout.card),
  '& > svg': { flexShrink: 0, color: theme.vars.palette.text.secondary },
}))

export const HoldingText = styled('div')(({ theme }) => ({
  flex: 1,
  minWidth: 0,
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(3),
  overflowWrap: 'anywhere',
}))

export const HoldingFigure = styled('span')(({ theme }) => ({
  ...theme.typography.subtitle1,
  flex: '0 0 auto',
  fontVariantNumeric: 'tabular-nums',
  whiteSpace: 'nowrap',
}))

// Mockup .pv-al: one service of a pass; with "Odečíst vstup" a thumb high. A name too long for the line wraps whole
// words, and "Odečíst vstup" goes down with its count, never apart from it.
export const AllowanceLine = styled('div', { shouldForwardProp: (prop) => prop !== 'action' })<{ action: boolean }>(
  ({ theme, action }) => ({
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing(4),
    overflowWrap: 'normal',
    minHeight: action ? px(tokens.space.minTarget) : undefined,
    '& > .grow': { flex: '1 1 auto', minWidth: 0 },
    '& > .end': {
      display: 'flex',
      alignItems: 'center',
      gap: theme.spacing(4),
      flex: 'none',
      marginLeft: 'auto',
      '& > button': { marginRight: theme.spacing(-2), paddingInline: theme.spacing(5) },
    },
  }),
)

// A row's text button in line with the text above it (mockup margin:4px 0 -6px -12px).
export const RowTextAction = styled('div')(({ theme }) => ({ margin: theme.spacing(2, 0, -3, -6) }))

// The links of "Permanentka má vstupy na rezervacích…": each a thumb high.
export const UpcomingLinks = styled('ul')(({ theme }) => ({
  listStyle: 'none',
  margin: 0,
  padding: 0,
  display: 'flex',
  flexDirection: 'column',
  '& a': {
    ...theme.typography.subtitle1,
    display: 'inline-flex',
    alignItems: 'center',
    minHeight: px(tokens.space.minTarget),
    color: theme.vars.palette.primary.main,
    fontVariantNumeric: 'tabular-nums',
  },
}))
