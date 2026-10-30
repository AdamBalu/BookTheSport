import { Card } from '@mui/material'
import { styled } from '@mui/material/styles'

import { layout } from 'src/app/theme'
import { mockupTokens } from 'src/app/tokens'
import { StaggerGroup } from 'src/components/motion/StaggerGroup'
import { TapCardLink } from 'src/components/TapCardLink'

const { booking } = mockupTokens

export const Section = styled('section')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.gap),
}))

// Mockup .grid2 on the phone, .grid4 on the desktop: one card per bookable activity.
export const Cards = styled(StaggerGroup)(({ theme }) => ({
  display: 'grid',
  gap: theme.spacing(layout.gap),
  gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
  [theme.breakpoints.up('md')]: { gridTemplateColumns: 'repeat(4, minmax(0, 1fr))' },
}))

// Mockup .card.tap: the court icon, the activity and its courts with today's free count.
export const ActivityCard = styled(TapCardLink)(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(2),
  minWidth: 0,
  overflowWrap: 'anywhere',
  '& > svg': { color: theme.vars.palette.accentInk, fontSize: booking.activityIcon, marginBottom: theme.spacing(1) },
}))

export const SkeletonCard = styled(Card)(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(3),
}))
