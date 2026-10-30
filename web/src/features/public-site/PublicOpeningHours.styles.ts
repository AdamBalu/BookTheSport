import { ButtonBase } from '@mui/material'
import { styled } from '@mui/material/styles'

import { staggeredEnter } from 'src/app/motion'
import { focusRing, layout, px } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'
import { StatusBadge } from 'src/components/StatusBadge'

import { desktopUp } from './publicHome.media'

const { hours, space } = mockupTokens

// Mockup .row.between: the clock and today's hours left, the open / closed badge right.
export const TodayRow = styled('div')(({ theme }) => ({
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
}))

export const TodayLabel = styled('div')(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
  minWidth: 0,
  '& > svg': { color: theme.vars.palette.text.secondary, [desktopUp]: { display: 'none' } },
}))

// Mockup .btn.link with its chevron, which turns over while the week is open.
export const WeekToggle = styled(ButtonBase)(({ theme }) => ({
  alignSelf: 'flex-start',
  gap: theme.spacing(4),
  height: tokens.space.minTarget,
  padding: 0,
  borderRadius: space.optionRadius,
  fontSize: px(tokens.type.label.size),
  fontWeight: tokens.type.button.weight,
  color: theme.vars.palette.accentInk,
  textUnderlineOffset: px(hours.linkUnderlineOffset),
  textDecorationThickness: px(hours.linkUnderline),
  '&:hover': { textDecoration: 'underline' },
  '&:active': { opacity: hours.linkPressedOpacity },
  '& > svg': {
    fontSize: hours.chevron,
    transition: `transform ${String(tokens.motion.state)}ms ${tokens.motion.ease}`,
  },
  '&[aria-expanded="true"] > svg': { transform: 'rotate(180deg)' },
  ...focusRing(theme),
}))

// Mockup [data-expand]: on every opening the rows and the exceptions title rise in turn, while closing is instant.
// [hidden] is display: none, and leaving it starts the CSS animations over.
export const Expand = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(4),
  '&[hidden]': { display: 'none' },
}))

// Mockup .hours / .hrow: label and hours on one line, hairlines between the rows, today in bold.
export const Hours = styled('dl')({ display: 'flex', flexDirection: 'column', margin: 0 })

export const HourRow = styled('div', { shouldForwardProp: (prop) => prop !== 'today' && prop !== 'step' })<{
  step: number
  today?: boolean
}>(({ theme, step, today = false }) => ({
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
  minHeight: hours.rowHeight,
  fontSize: px(tokens.type.label.size),
  fontWeight: today ? tokens.type.button.weight : tokens.type.body.weight,
  '&:not(:first-of-type)': { borderTop: `${px(space.hairline)} solid ${theme.vars.palette.divider}` },
  '& dt, & dd': { margin: 0 },
  '& dd': { fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' },
  ...staggeredEnter(step),
}))

export const TodayBadge = styled(StatusBadge)(({ theme }) => ({
  height: hours.todayBadgeHeight,
  marginLeft: theme.spacing(3),
  fontSize: hours.todayBadgeSize,
  verticalAlign: 'middle',
}))

export const ExceptionsTitle = styled('p', { shouldForwardProp: (prop) => prop !== 'step' })<{ step: number }>(
  ({ theme, step }) => ({
    ...theme.typography.subtitle1,
    margin: theme.spacing(3, 0, 0),
    ...staggeredEnter(step),
  }),
)
