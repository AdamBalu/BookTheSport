import { styled } from '@mui/material/styles'

import { Segment, segmentedHug } from 'src/components/SegmentedControl.styles'

import type { ButtonBase } from '@mui/material'

// The tabs' own width at every count, however many there are; on a phone without their icons (mockup .pv-tabs).
export const TabsNav = styled('nav')(({ theme }) => ({
  '& > div': segmentedHug(theme),
  [theme.breakpoints.down('sm')]: { '& svg': { display: 'none' } },
}))

// A segment of the mockup's .seg that is a link: the current tab reads as a chosen segment.
export const TabLink = styled(Segment)(({ theme }) => ({
  flex: '0 0 auto',
  textDecoration: 'none',
  '&[aria-current="page"]': {
    backgroundColor: theme.vars.palette.accentTint,
    color: theme.vars.palette.accentStrong,
  },
})) as typeof ButtonBase
