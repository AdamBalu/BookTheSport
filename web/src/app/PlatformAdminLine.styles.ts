import { styled } from '@mui/material/styles'

import { focusRing, layout } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'

const { caption, label } = tokens.type

// One quiet line above the customer shell: the page's own background and a hairline, never a card.
export const Line = styled('div')(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: theme.spacing(4),
  padding: theme.spacing(0, layout.card),
  fontSize: caption.size,
  fontWeight: caption.weight,
  lineHeight: caption.lineHeight,
  color: theme.vars.palette.text.secondary,
  boxShadow: `0 ${String(mockupTokens.space.hairline)}px 0 ${theme.vars.palette.divider}`,
  [theme.breakpoints.up('md')]: { justifyContent: 'center', padding: theme.spacing(0, layout.pageInset) },
}))

export const ConsoleLink = styled('a')(({ theme }) => ({
  display: 'inline-flex',
  alignItems: 'center',
  flexShrink: 0,
  minHeight: tokens.space.minTarget,
  fontWeight: label.weight,
  color: theme.vars.palette.accentInk,
  textDecoration: 'none',
  '&:hover': { textDecoration: 'underline' },
  ...focusRing(theme),
}))

// A second, lesser part of the line, left out on a phone, where the first already takes the width.
export const LineAside = styled('span')(({ theme }) => ({
  display: 'none',
  [theme.breakpoints.up('md')]: { display: 'inline' },
}))
