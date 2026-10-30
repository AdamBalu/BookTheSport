import { type CSSObject, styled, type Theme } from '@mui/material/styles'

import { layout } from 'src/app/theme'

// Mockup .grid2 with align-items: start: an editor page's two card columns, under each other below md.
export const columnsGrid = (theme: Theme): CSSObject => ({
  display: 'grid',
  alignItems: 'start',
  gap: theme.spacing(layout.gap),
  gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
  [theme.breakpoints.down('md')]: { gridTemplateColumns: 'minmax(0, 1fr)', gap: theme.spacing(layout.section) },
})

export const ColumnsGrid = styled('div')(({ theme }) => columnsGrid(theme))
