import { Card } from '@mui/material'
import { styled } from '@mui/material/styles'

import { layout, px } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'
import { Notice } from 'src/components/Notice'
import { TapCardLink } from 'src/components/TapCardLink'

const { booking, space } = mockupTokens

// Mockup .py-note-act: the note and its button in one line; on the phone the button takes its own, full width.
export const NoticeAction = styled(Notice)(({ theme }) => ({
  flexWrap: 'wrap',
  alignItems: 'center',
  [theme.breakpoints.down('md')]: { '& > button, & > a': { flexBasis: '100%' } },
}))

export const NoticeActionText = styled('span')({ flex: 1, flexBasis: px(booking.noticeTextMin) })

export const Stack = styled('section')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.gap),
  minWidth: 0,
}))

// Mockup .watch: the watch button and the part chips side by side on the desktop, stacked on the phone.
export const WatchRow = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.gap),
  [theme.breakpoints.up('md')]: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: theme.spacing(6) },
}))

export const Parts = styled('div')(({ theme }) => ({ display: 'flex', flexWrap: 'wrap', gap: theme.spacing(4) }))

// Mockup .btn.done: the watch that is on, on the success tint with its check.
export const Watching = styled('p')(({ theme }) => ({
  margin: 0,
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: theme.spacing(4),
  minHeight: tokens.space.buttonHeight,
  padding: theme.spacing(0, 11),
  borderRadius: tokens.space.radius,
  backgroundColor: theme.vars.palette.successTint,
  color: theme.vars.palette.accentStrong,
  ...theme.typography.button,
}))

// Mockup .grid3 of .card.tap.selectable: the nearest free times.
export const NearestGrid = styled('div')(({ theme }) => ({
  display: 'grid',
  gap: theme.spacing(layout.gap),
  gridTemplateColumns: 'minmax(0, 1fr)',
  [theme.breakpoints.up('md')]: { gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' },
}))

export const TapCard = styled(TapCardLink)(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: theme.spacing(layout.gap),
  minHeight: space.listItemHeight,
  '& > svg': { flexShrink: 0, fontSize: booking.activityIcon },
  '& > svg:first-of-type': { color: theme.vars.palette.accentInk },
  '& > svg:last-of-type': { color: theme.vars.palette.text.secondary },
}))

export const Grow = styled('span')({
  flex: 1,
  minWidth: 0,
  display: 'flex',
  flexDirection: 'column',
  overflowWrap: 'anywhere',
})

// Mockup .check: the empty round check of a selectable card.
export const Check = styled('span')(({ theme }) => ({
  flex: '0 0 auto',
  width: space.check,
  height: space.check,
  borderRadius: space.check / 2,
  border: `${px(space.ring)} solid ${theme.vars.palette.divider}`,
}))

export const NoticeCard = styled(Card)(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'flex-start',
  gap: theme.spacing(layout.gap),
  padding: theme.spacing(layout.section),
})) as typeof Card
