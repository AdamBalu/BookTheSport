import { InputBase } from '@mui/material'
import { styled } from '@mui/material/styles'

import { layout, px } from 'src/app/theme'
import { mockupTokens } from 'src/app/tokens'
import { Enter } from 'src/components/motion/Enter'

import { calendarWidth } from './calendarLayout'

const { space } = mockupTokens

export const Root = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'flex-start',
  gap: theme.spacing(3),
  maxWidth: '100%',
}))

export const Fields = styled('div')(({ theme }) => ({ display: 'flex', gap: theme.spacing(4) }))

export const Field = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(3),
  '& label': {
    ...theme.typography.caption,
    fontWeight: theme.typography.subtitle1.fontWeight,
    color: theme.vars.palette.text.secondary,
  },
}))

export const RangeInput = styled(InputBase)(({ theme }) => ({
  width: space.rangeFieldWidth,
  '&[data-active="true"]': {
    boxShadow: `inset 0 0 0 ${px(space.ring)} ${theme.vars.palette.primary.main}`,
  },
}))

export const Card = styled(Enter)(({ theme }) => ({
  width: calendarWidth,
  maxWidth: '100%',
  padding: theme.spacing(space.calendarPadding / 2),
  borderRadius: theme.shape.borderRadius,
  backgroundColor: theme.vars.palette.background.paper,
  boxShadow: theme.vars.palette.shadow.popover,
  // Phones are narrower than the drawn card: tighter padding and gaps keep every day a 44 px target.
  [theme.breakpoints.down('sm')]: {
    padding: theme.spacing(layout.card / 2),
    '& .MuiDayCalendar-header, & .MuiDayCalendar-weekContainer, & .MuiDayCalendar-monthContainer': {
      gap: space.dayGap / 2,
    },
  },
}))

export const Footer = styled('div')(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  marginTop: theme.spacing(6),
}))
