import { styled } from '@mui/material/styles'

import { layout } from 'src/app/theme'
import { ListRowButton } from 'src/components/ListSurface.styles'

// The status at the row's end: a point on the row's padding that takes no space, the status left of it.
export const RowStatus = styled('span')(({ theme }) => ({
  position: 'absolute',
  top: 0,
  bottom: 0,
  right: theme.spacing(layout.card),
}))

// Mockup .item.tap in var(--danger): the two delete actions, as text rows.
export const DangerRowButton = styled(ListRowButton)(({ theme }) => ({
  color: theme.vars.palette.error.main,
  '&:hover': { backgroundColor: theme.vars.palette.dangerTint },
}))
