import { styled } from '@mui/material/styles'

import { tokens } from 'src/app/tokens'

// A loading backup card in the place of the mockup's .card.flat.selectable (same padding, radius and canvas fill).
export const SkeletonCard = styled('div')(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  gap: theme.spacing(5),
  padding: theme.spacing(8),
  borderRadius: tokens.space.radius,
  backgroundColor: theme.vars.palette.background.default,
}))

export const SkeletonText = styled('div')({ display: 'flex', flexDirection: 'column', flex: 1, minWidth: 0 })
