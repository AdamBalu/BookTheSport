import { styled } from '@mui/material/styles'

import { ListRowButton } from 'src/components/ListSurface.styles'

// Mockup .fsave with margin:-10px 0: the status slot takes no height from its row, so nothing shifts.
export const RowStatus = styled('span')(({ theme }) => ({
  display: 'contents',
  '& > *': { margin: theme.spacing(-5, 0) },
}))

// Mockup .item.tap in var(--danger): the two delete actions, as text rows.
export const DangerRowButton = styled(ListRowButton)(({ theme }) => ({
  color: theme.vars.palette.error.main,
  '&:hover': { backgroundColor: theme.vars.palette.dangerTint },
}))
