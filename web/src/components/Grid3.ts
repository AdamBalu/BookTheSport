import { styled } from '@mui/material/styles'

import { layout } from 'src/app/theme'

// Mockup .grid3: three equal columns a gap apart; stacked below the sm breakpoint.
export const Grid3 = styled('div')(({ theme }) => ({
  display: 'grid',
  gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
  gap: theme.spacing(layout.gap),
  [theme.breakpoints.down('sm')]: { gridTemplateColumns: 'minmax(0, 1fr)' },
}))
