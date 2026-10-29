import { Button } from '@mui/material'
import { styled } from '@mui/material/styles'

import { layout } from 'src/app/theme'
import { mockupTokens } from 'src/app/tokens'

// The sign-up composition of screen-sign-in; on wider screens the same column centred (mockup .cd-auth width).
export const Column = styled('form')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.section),
  width: '100%',
  maxWidth: mockupTokens.space.authColumnWidth,
  margin: '0 auto',
}))

export const Heading = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(2),
}))

export const Stack = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.gap),
}))

// "Zobrazit podmínky" under the terms consent card, opening the text in a dialog (design §5).
export const ShowTerms = styled(Button)({ alignSelf: 'flex-start' })
