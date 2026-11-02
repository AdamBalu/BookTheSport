import { Skeleton } from '@mui/material'
import { styled } from '@mui/material/styles'

import { mockupTokens, tokens } from 'src/app/tokens'

// The balance on the centre's accent, its caption and figure in the on-accent: an owner's exception to "no KPI tiles"
// for this one figure. The plain fill stands in where a browser can't mix the gradient's far stop.
export const BalanceCard = styled('section')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(2),
  minWidth: 0,
  padding: tokens.space.cardPadding,
  borderRadius: tokens.space.radius,
  color: theme.vars.palette.primary.contrastText,
  backgroundColor: theme.vars.palette.primary.main,
  backgroundImage: theme.vars.palette.balanceGradient,
  boxShadow: theme.vars.palette.shadow.card,
}))

export const BalanceCaption = styled('p')(({ theme }) => ({ margin: 0, ...theme.typography.caption }))

export const BalanceSkeleton = styled(Skeleton)(({ theme }) => ({
  backgroundColor: `color-mix(in srgb, ${theme.vars.palette.primary.contrastText} ${String(mockupTokens.balanceCard.skeletonInk)}%, transparent)`,
}))
