import { styled } from '@mui/material/styles'

import { layout } from 'src/app/theme'

// The admin pages' title row: title and caption on the left, the page action on the right.
export const PageHeader = styled('div')(({ theme }) => ({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
}))

export const TitleBlock = styled('div')({ flex: 1, minWidth: 0 })
