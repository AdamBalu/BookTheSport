import { styled } from '@mui/material/styles'

import { layout, px } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'

// Mockup .py-ro: a read-only row; hairlines between rows, none on the block's edges.
export const ReadRow = styled('div')(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: theme.spacing(layout.gap),
  minHeight: tokens.space.minTarget,
  '& + &': { boxShadow: `0 -${px(mockupTokens.space.hairline)} 0 ${theme.vars.palette.divider}` },
}))
