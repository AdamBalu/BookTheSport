import { Card, Skeleton } from '@mui/material'
import { styled, type Theme } from '@mui/material/styles'

import { layout, px } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'

const { receptionCalendar: cal, space } = mockupTokens

// Mockup .main > .row: the customer search and "Nová rezervace" at the far end. On a phone the search takes its own row:
// beside the button it would leave no room to read a name.
export const HeaderRow = styled('div')(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
  '& > button': { marginLeft: 'auto', flex: '0 0 auto' },
  [theme.breakpoints.down('sm')]: { flexWrap: 'wrap' },
}))

export const NewBookingBone = styled(Skeleton)({ marginLeft: 'auto', flex: '0 0 auto' })

// Mockup .row.wrap: ‹ the day ›, "Dnes" and the stale line on the left; the sport, the court and Den / Týden right.
export const DateRow = styled('div')(({ theme }) => ({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
  '& > .end': {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: theme.spacing(layout.gap),
    marginLeft: 'auto',
  },
}))

export const DateGroup = styled('div')(({ theme }) => ({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: theme.spacing(2),
}))

// Mockup .rcg-stale (G-R8): the quiet warning line with its "obnovit" link.
export const Stale = styled('p')(({ theme }) => ({
  display: 'inline-flex',
  alignItems: 'center',
  gap: theme.spacing(3),
  margin: 0,
  color: theme.vars.palette.warning.main,
  ...theme.typography.caption,
  fontWeight: mockupTokens.type.segment.weight,
  '& > button': { color: 'inherit', minHeight: tokens.space.minTarget, fontWeight: tokens.type.button.weight },
}))

const swatchBase = (theme: Theme) => ({
  backgroundColor: theme.vars.palette.background.paper,
  boxShadow: `inset 0 0 0 ${px(space.hairline)} ${theme.vars.palette.divider}`,
})

// Mockup .legend (v1: no MultiSport, D3; the held and flagged marks of the gap frames).
export const Legend = styled('ul')(({ theme }) => ({
  display: 'flex',
  flexWrap: 'wrap',
  gap: px(cal.legendGap),
  margin: 0,
  padding: 0,
  listStyle: 'none',
  ...theme.typography.legend,
  color: theme.vars.palette.text.secondary,
  '& > li': { display: 'inline-flex', alignItems: 'center', gap: theme.spacing(3) },
  '& i': {
    width: cal.legendSwatch,
    height: cal.legendSwatch,
    borderRadius: cal.legendSwatchRadius,
    ...swatchBase(theme),
  },
  '& b': { fontSize: px(cal.markSize), fontWeight: tokens.type.button.weight },
  '& .unpaid i': { backgroundColor: theme.vars.palette.warningTint, boxShadow: 'none' },
  '& .unpaid b, & .flagged svg': { color: theme.vars.palette.warning.main },
  '& .benefit i': { boxShadow: 'none', border: `${px(space.ring)} dashed ${theme.vars.palette.warning.main}` },
  '& .benefit b': { color: theme.vars.palette.primary.main },
  '& .checkedIn b': { color: theme.vars.palette.success.main },
  '& .noShow i': { backgroundColor: theme.vars.palette.dangerTint, boxShadow: 'none' },
  '& .held i': { boxShadow: 'none', border: `${px(space.ring)} dashed ${theme.vars.palette.text.secondary}` },
  '& .flagged i': { boxShadow: `inset 0 0 0 ${px(space.ring)} ${theme.vars.palette.warning.main}` },
  '& .flagged svg': { fontSize: px(cal.markIcon) },
  '& .past i': { opacity: cal.pastOpacity },
  '& .closed i': {
    background: `repeating-linear-gradient(135deg, ${theme.vars.palette.stripe} 0 ${px(cal.legendHatch)}, transparent ${px(cal.legendHatch)} ${px(cal.legendHatch * 2)})`,
  },
}))

// Mockup .card .empty of the grid's place (G-R1 error, G-R2): a muted icon, one line, its action.
export const StateCard = styled(Card)(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
  padding: theme.spacing(24, 8),
  textAlign: 'center',
  '& > svg': { color: theme.vars.palette.text.secondary },
}))
