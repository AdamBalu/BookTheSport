import { styled } from '@mui/material/styles'

import { layout } from 'src/app/theme'

// The title takes tabular figures (mockup .lbl.tnum), so dates and times of a list line up.
export const ChoiceText = styled('span')({
  display: 'flex',
  flexDirection: 'column',
  flex: 1,
  minWidth: 0,
  '& > :first-of-type': { fontVariantNumeric: 'tabular-nums' },
})

// Mockup .stack: the cards under each other, a gap apart.
export const ChoiceStack = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.gap),
}))
