import { styled } from '@mui/material/styles'

import { layout } from 'src/app/theme'

// Mockup .grid2: two equal columns a gap apart; stackOnPhone puts them under each other below the sm breakpoint.
export const Grid2 = styled('div', { shouldForwardProp: (prop) => prop !== 'stackOnPhone' })<{
  stackOnPhone?: boolean
}>(({ theme, stackOnPhone = false }) => ({
  display: 'grid',
  gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
  gap: theme.spacing(layout.gap),
  ...(stackOnPhone && { [theme.breakpoints.down('sm')]: { gridTemplateColumns: 'minmax(0, 1fr)' } }),
}))
