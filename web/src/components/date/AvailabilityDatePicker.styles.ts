import { styled } from '@mui/material/styles'

import { layout } from 'src/app/theme'
import { mockupTokens } from 'src/app/tokens'
import { StaggerGroup } from 'src/components/motion/StaggerGroup'

import { calendarWidth } from './calendarLayout'

const { space } = mockupTokens

export const PopoverCalendar = styled('div')(({ theme }) => ({
  width: calendarWidth,
  maxWidth: '100%',
  padding: theme.spacing(space.calendarPadding / 2),
}))

export const Legend = styled(StaggerGroup)(({ theme }) => ({
  display: 'flex',
  flexWrap: 'wrap',
  gap: theme.spacing(7),
  marginTop: theme.spacing(layout.gap),
  ...theme.typography.legend,
  color: theme.vars.palette.text.secondary,
  '& > span': { display: 'inline-flex', alignItems: 'center', gap: theme.spacing(3) },
  '& i': { width: space.legendDot, height: space.legendDot, borderRadius: space.dotRadius },
  '& .free': { backgroundColor: theme.vars.palette.primary.main },
  '& .soldOut': { backgroundColor: theme.vars.palette.divider },
}))
