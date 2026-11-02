import { styled } from '@mui/material/styles'

import { layout, px } from 'src/app/theme'
import { mockupTokens } from 'src/app/tokens'
import { Badge } from 'src/components/StateView.styles'

// Mockup .py-ic: the state badge with its larger icon.
export const ResultBadge = styled(Badge)({
  '& > svg': { width: mockupTokens.checkout.okIcon, height: mockupTokens.checkout.okIcon },
})

export const WaitingLoader = styled('div')(({ theme }) => ({ color: theme.vars.palette.accentInk }))

// Mockup .py-col: every result on one axis, one width and one rhythm, on the phone and on the widest screen.
export const ResultColumn = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.section),
  width: '100%',
  maxWidth: px(mockupTokens.wallet.resultColumn),
  margin: '0 auto',
}))

export const ResultActions = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.gap),
}))
