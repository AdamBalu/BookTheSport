import { styled } from '@mui/material/styles'

import { layout } from 'src/app/theme'
import { Segment } from 'src/components/SegmentedControl.styles'

import type { ButtonBase } from '@mui/material'

// Mockup .pv-tabs: on a phone the row scrolls sideways under the page, bleeding to the screen's edges.
export const TabsScroller = styled('nav')(({ theme }) => ({
  [theme.breakpoints.down('sm')]: {
    overflowX: 'auto',
    scrollbarWidth: 'none',
    margin: theme.spacing(-3, -layout.card),
    padding: theme.spacing(3, layout.card),
    '&::-webkit-scrollbar': { display: 'none' },
    '& > div': { width: 'max-content', maxWidth: 'none' },
    '& svg': { display: 'none' },
  },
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
