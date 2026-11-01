import { Typography } from '@mui/material'
import { styled } from '@mui/material/styles'

import { layout } from 'src/app/theme'
import { DataTable } from 'src/components/DataTable.styles'

export const Block = styled('section')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.gap),
  minWidth: 0,
}))

export const RefundTable = styled(DataTable)({
  '& th.num, & td.num': { textAlign: 'right', fontVariantNumeric: 'tabular-nums' },
  '& td.end': { textAlign: 'right' },
  '& td.wrap': { whiteSpace: 'normal' },
})

export const Lines = styled('span')({ display: 'flex', flexDirection: 'column', minWidth: 0 })

export const RowActions = styled('span')(({ theme }) => ({
  display: 'inline-flex',
  justifyContent: 'flex-end',
  gap: theme.spacing(layout.gap),
}))

export const RefundCard = styled('div')(({ theme }) => ({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'flex-start',
  gap: theme.spacing(layout.gap),
  padding: theme.spacing(7, layout.card),
}))

export const CardLines = styled('span')({ display: 'flex', flexDirection: 'column', flex: 1, minWidth: 0 })

export const CardEnd = styled('span')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'flex-end',
  gap: theme.spacing(2),
}))

export const CardActions = styled('div')(({ theme }) => ({
  display: 'flex',
  flex: '1 0 100%',
  gap: theme.spacing(layout.gap),
  '& > *': { flex: 1 },
}))

export const AmountText = styled(Typography)({
  fontVariantNumeric: 'tabular-nums',
  whiteSpace: 'nowrap',
}) as typeof Typography

export const MutedName = styled('span')(({ theme }) => ({ color: theme.vars.palette.text.secondary }))

export const MutedLine = styled('p')(({ theme }) => ({
  margin: 0,
  color: theme.vars.palette.text.secondary,
}))
