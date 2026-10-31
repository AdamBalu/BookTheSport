import { Popper } from '@mui/material'
import { styled } from '@mui/material/styles'

import { enterAnimation, motion } from 'src/app/motion'
import { layout, px } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'
import { InfoNote } from 'src/components/InfoNote'

const { receptionCalendar: cal, space } = mockupTokens

export const CardPopper = styled(Popper)({ zIndex: 40 })

// Mockup .hovercard (G-R11): 290 px beside the block, the raised shadow, rows 10 px apart, 13 px text.
export const Card = styled('div')(({ theme }) => ({
  width: cal.hoverWidth,
  maxWidth: `calc(100vw - ${px(tokens.space.section * 2)})`,
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.gap),
  padding: theme.spacing(layout.card),
  borderRadius: tokens.space.radius,
  backgroundColor: theme.vars.palette.background.paper,
  boxShadow: theme.vars.palette.shadow.popover,
  ...theme.typography.caption,
  color: theme.vars.palette.text.primary,
  ...enterAnimation(motion.rise),
}))

export const Who = styled('div')(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  gap: theme.spacing(4),
  minWidth: 0,
  '& > div': { minWidth: 0, flex: 1 },
  '& a': { color: 'inherit', textDecoration: 'none' },
  '& a:hover': { textDecoration: 'underline' },
}))

export const Badges = styled('div')(({ theme }) => ({ display: 'flex', flexWrap: 'wrap', gap: theme.spacing(3) }))

// The closure or outside-hours line (G-R4): the caution note at the card's 13 px text.
export const FlagNote = styled(InfoNote)(({ theme }) => ({
  padding: theme.spacing(6, 7),
  ...theme.typography.caption,
  color: theme.vars.palette.text.primary,
  '& > svg': { flexShrink: 0 },
}))

export const Divider = styled('hr')(({ theme }) => ({
  width: '100%',
  margin: 0,
  border: 0,
  borderTop: `${px(space.hairline)} solid ${theme.vars.palette.divider}`,
}))

// Mockup .row.between: the muted label and its value.
export const Row = styled('div')(({ theme }) => ({
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'flex-start',
  gap: theme.spacing(4),
  '& > dt': { color: theme.vars.palette.text.secondary, margin: 0 },
  '& > dd': { margin: 0, textAlign: 'right', fontVariantNumeric: 'tabular-nums', minWidth: 0 },
}))

export const Rows = styled('dl')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.gap),
  margin: 0,
}))

export const NoteList = styled('dd')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(4),
  '& > span': { display: 'flex', flexDirection: 'column' },
  '& .by, & .more': { color: theme.vars.palette.text.secondary },
}))

// Mockup .grid2 at the card's end: "Otevřít" alone, or beside "Check-in" (G-K14).
export const Actions = styled('div')(({ theme }) => ({
  display: 'flex',
  gap: theme.spacing(layout.gap),
}))
